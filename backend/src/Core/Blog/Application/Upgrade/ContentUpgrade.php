<?php

declare(strict_types=1);

namespace App\Core\Blog\Application\Upgrade;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\ContentModel;
use App\Core\Blog\Application\CurrentActor;
use App\Core\Blog\Application\LanguageSnapshots;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Domain\LanguageState;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\LegacyLanguageStates;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Snapshot;
use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Domain\Block;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\PageContentLifecycle;
use Psr\Log\LoggerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * The upgrade of an installation from Markdown bodies to blocks and language states (R-32-70 to R-32-83). Per content,
 * in its own writing transaction: a page gets one `text` block per chunk of its body (shared block id across
 * languages), every content gets the language states of the pure R-32-82 mapping with their snapshots. The old
 * columns, `blog_post_translation.body_markdown` above all, are only read. The public site ignores all of it until
 * `commit()` switches `content.model` (R-32-72); `rollback()` removes what this service created, and only before that.
 */
final readonly class ContentUpgrade
{
    public const int CHUNK = 20000;

    public function __construct(
        private BlogRepository $blog,
        private BlockStore $blocks,
        private BlockCatalog $catalog,
        private LanguageStateStore $states,
        private LanguageSnapshots $snapshots,
        private UpgradeLedger $ledger,
        private ContentModel $model,
        private Transaction $transaction,
        private MediaWriteLock $lock,
        private PageContentLifecycle $pages,
        private Clock $clock,
        private CurrentActor $actor,
        private LoggerInterface $securityLogger,
    ) {
    }

    /** The report of every content; with `$write` it also converts what is missing or stale, otherwise it writes nothing.
     * @return list<UpgradeRow> */
    public function run(bool $write): array
    {
        $rows = [];
        $items = $this->ledger->items();

        foreach ($this->ledger->contentIds() as $id) {
            $rows[] = $this->content($id, $items[$id] ?? null, $write);
            $this->ledger->release();
        }

        if ($write) {
            $this->securityLogger->info('Content upgrade converted.', ['event' => 'content_upgrade', 'step' => 'convert', 'result' => 'success', 'actorId' => $this->actor->id() ?? 'console', 'contents' => \count(array_filter($rows, static fn (UpgradeRow $row): bool => \in_array($row->action, [UpgradeRow::CONVERT, UpgradeRow::REFRESH], true)))]);
        }

        return $rows;
    }

    /** Switches the public site to blocks and language states. */
    public function commit(): void
    {
        $this->transaction->runWriting(fn () => $this->model->switchTo(ContentModel::BLOCKS));
        $this->securityLogger->info('Content upgrade committed.', ['event' => 'content_upgrade', 'step' => 'commit', 'result' => 'success', 'actorId' => $this->actor->id() ?? 'console']);
    }

    /** Removes the blocks, states and snapshots this service created; refuses once the site is on blocks.
     * @return array{rolledBack: int, kept: list<string>} `kept` are the contents whose blocks or states an editor changed after staging: those rows stay
     *
     * @throws \LogicException after the commit (restore the pre-upgrade backup instead) */
    public function rollback(): array
    {
        if ($this->model->isBlocks()) {
            throw new \LogicException('The upgrade is committed; roll back by restoring the pre-upgrade backup.');
        }
        $count = 0;
        $kept = [];

        foreach ($this->ledger->items() as $id => $item) {
            $this->atomically(function () use ($id, $item, &$kept): void {
                if ($item['blocks']) {
                    if ($this->blocksDigest($id) === $item['blocksDigest']) {
                        $this->blocks->replace($id, []);
                    } else {
                        $kept[$id] = $id;
                    }
                }

                if ($item['states']) {
                    if ($this->statesDigest($id) === $item['statesDigest']) {
                        $this->states->deleteContent($id);
                    } else {
                        $kept[$id] = $id;
                    }
                }
                $this->ledger->forget($id);
            });
            ++$count;
        }
        $this->model->reset();
        $this->securityLogger->info('Content upgrade rolled back.', ['event' => 'content_upgrade', 'step' => 'rollback', 'result' => 'success', 'actorId' => $this->actor->id() ?? 'console', 'contents' => $count, 'kept' => \count($kept)]);

        return ['rolledBack' => $count, 'kept' => array_values($kept)];
    }

    /** @param array{fingerprint: string, blocks: bool, states: bool, blocksDigest: ?string, statesDigest: ?string}|null $item */
    private function content(string $id, ?array $item, bool $write): UpgradeRow
    {
        $post = $this->blog->post($id);

        if (!$post instanceof Post) {
            return new UpgradeRow($id, 'post', '', UpgradeRow::ABORTED, 0, [], 'missing');
        }
        $translations = $this->blog->postTranslations($id);
        $title = mb_scrub($translations[0]->title ?? '', 'UTF-8');
        $bad = $this->invalidLocales($translations);

        if ([] !== $bad) {
            return new UpgradeRow($id, $post->kind, $title, UpgradeRow::ABORTED, 0, [], 'invalid_utf8: ' . implode(',', $bad));
        }
        $fingerprint = $this->fingerprint($post, $translations);

        if (null !== $item && $item['fingerprint'] === $fingerprint) {
            return new UpgradeRow($id, $post->kind, $title, UpgradeRow::UNCHANGED, 0, $this->languages($post, $translations), 'already converted');
        }
        $page = 'page' === $post->kind;
        $blocksNeeded = $page && (null === $item ? [] === $this->blocks->find($id) : $item['blocks'] && $this->blocksDigest($id) === $item['blocksDigest']);
        $statesNeeded = null === $item ? [] === $this->states->states($id) : $item['states'] && $this->statesDigest($id) === $item['statesDigest'];
        $languages = $this->languages($post, $translations);

        if (!$blocksNeeded && !$statesNeeded) {
            if ($write && null !== $item) {
                // Whatever an editor changed since staging stays flagged (see `flags()`); a content with nothing staged left leaves the ledger.
                $this->atomically(function () use ($id, $item, $fingerprint): void {
                    [$blocksFlag, $blocksDigest, $statesFlag, $statesDigest] = $this->flags($id, $item, false, false);

                    if ($blocksFlag || $statesFlag) {
                        $this->ledger->record($id, $fingerprint, $blocksFlag, $statesFlag, $blocksDigest, $statesDigest);
                    } else {
                        $this->ledger->forget($id);
                    }
                });
                $this->model->reset();
            }

            return new UpgradeRow($id, $post->kind, $title, UpgradeRow::UNCHANGED, 0, $languages, null === $item ? 'already has blocks and states' : 'edited since staging; kept');
        }
        $blocks = $blocksNeeded ? $this->convert($translations) : [];
        $action = null === $item ? UpgradeRow::CONVERT : UpgradeRow::REFRESH;

        if ($write) {
            $this->atomically(function () use ($post, $translations, $blocks, $blocksNeeded, $statesNeeded, $item, $fingerprint): void {
                if ($blocksNeeded) {
                    $this->blocks->replace($post->id, $blocks);
                }

                if ($statesNeeded) {
                    $this->materialise($post, $translations);
                }
                [$blocksFlag, $blocksDigest, $statesFlag, $statesDigest] = $this->flags($post->id, $item, $blocksNeeded, $statesNeeded);
                $this->ledger->record($post->id, $fingerprint, $blocksFlag, $statesFlag, $blocksDigest, $statesDigest);
            });
            $this->model->reset();
        }

        return new UpgradeRow($id, $post->kind, $title, $action, \count($blocks), $statesNeeded ? $languages : []);
    }

    /**
     * The one place that decides what the ledger flags after a run, for every staged artefact alike (#1243): an artefact staged earlier
     * keeps its flag when an editor changed it since, because the flag is what hides it from the public site until the commit. The digest
     * then stays the stale one from staging, so a rollback recognises the editor's rows and keeps them.
     *
     * @param array{fingerprint: string, blocks: bool, states: bool, blocksDigest: ?string, statesDigest: ?string}|null $item
     *
     * @return array{bool, ?string, bool, ?string} flag and digest of the blocks, flag and digest of the states
     */
    private function flags(string $id, ?array $item, bool $blocksStaged, bool $statesStaged): array
    {
        return [
            ...$this->flag($blocksStaged, $item['blocks'] ?? false, $item['blocksDigest'] ?? null, fn (): string => $this->blocksDigest($id)),
            ...$this->flag($statesStaged, $item['states'] ?? false, $item['statesDigest'] ?? null, fn (): string => $this->statesDigest($id)),
        ];
    }

    /** @param \Closure(): string $fresh
     * @return array{bool, ?string} */
    private function flag(bool $stagedNow, bool $stagedBefore, ?string $before, \Closure $fresh): array
    {
        return match (true) {
            $stagedNow    => [true, $fresh()],
            $stagedBefore => [true, $before],
            default       => [false, null],
        };
    }

    /** A digest of the block set as stored; equal to the digest taken at staging means nobody changed it since. */
    private function blocksDigest(string $contentId): string
    {
        return hash('sha256', json_encode(array_map(static fn (Block $block): array => $block->toArray(), $this->blocks->find($contentId)), \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE));
    }

    /** The same for the state rows (status, snapshots, version: a transition or a saved draft changes it). */
    private function statesDigest(string $contentId): string
    {
        return hash('sha256', serialize(array_map(static fn (LanguageState $state): array => [$state->locale, $state->status->value, $state->draftSnapshotId, $state->publishedSnapshotId, $state->publishAt?->format('c'), $state->publishedAt?->format('c'), $state->version], $this->states->states($contentId))));
    }

    /** One block per chunk position; a language that has fewer chunks has no text in the later blocks.
     * @param list<PostTranslation> $translations
     *
     * @return list<Block> */
    private function convert(array $translations): array
    {
        $chunks = [];

        foreach ($translations as $t) {
            if ('' !== trim($t->bodyMarkdown)) {
                $chunks[$t->locale] = MarkdownSplitter::split($t->bodyMarkdown, self::CHUNK);
            }
        }
        $version = $this->catalog->get('text')?->version() ?? 1;
        $blocks = [];

        for ($i = 0, $n = [] === $chunks ? 0 : max(array_map(\count(...), $chunks)); $i < $n; ++$i) {
            $texts = [];

            foreach ($chunks as $locale => $parts) {
                if (isset($parts[$i])) {
                    $texts[$locale] = ['body' => $parts[$i]];
                }
            }
            $blocks[] = new Block(Uuid::v7()->toRfc4122(), 'text', $version, [], $texts);
        }

        return $blocks;
    }

    /** Writes the state rows and snapshots of the R-32-82 mapping (the draft snapshot from the current row, a published snapshot with the kept `publishedAt`).
     * @param list<PostTranslation> $translations */
    private function materialise(Post $post, array $translations): void
    {
        $this->states->deleteContent($post->id);
        $derived = LegacyLanguageStates::derive($post->status, $post->publishedAt, array_map(static fn (PostTranslation $t): string => $t->locale, $translations), $this->clock->now());

        foreach ($translations as $t) {
            $status = $derived[$t->locale];
            $draft = $this->snapshots->capture($post, $t, 'draft');
            $this->states->addSnapshot($draft);
            $published = LanguageStatus::Published === $status ? $draft->as('published', Uuid::v7()->toRfc4122(), $post->publishedAt ?? $this->clock->now(), null) : null;

            if ($published instanceof Snapshot) {
                $this->states->addSnapshot($published);
            }
            $this->states->save(new LanguageState($post->id, $t->locale, $status, $draft->id, $published?->id, LanguageStatus::Scheduled === $status ? $post->publishedAt : null, LanguageStatus::Published === $status ? $post->publishedAt : null));
        }
    }

    /** @param list<PostTranslation> $translations
     * @return array<string, string> */
    private function languages(Post $post, array $translations): array
    {
        return array_map(static fn (LanguageStatus $status): string => $status->value, LegacyLanguageStates::derive($post->status, $post->publishedAt, array_map(static fn (PostTranslation $t): string => $t->locale, $translations), $this->clock->now()));
    }

    /** @param list<PostTranslation> $translations
     * @return list<string> */
    private function invalidLocales(array $translations): array
    {
        $bad = [];

        foreach ($translations as $t) {
            foreach ([$t->title, $t->slug, $t->excerpt, $t->bodyMarkdown, $t->seoTitle ?? '', $t->metaDescription ?? ''] as $text) {
                if (!mb_check_encoding($text, 'UTF-8')) {
                    $bad[] = $t->locale;

                    break;
                }
            }
        }

        return $bad;
    }

    /** What the conversion reads: the post-level status and time and every translation row. A changed fingerprint means the old columns moved on since the last run.
     * @param list<PostTranslation> $translations */
    private function fingerprint(Post $post, array $translations): string
    {
        return hash('sha256', serialize([$post->status, $post->publishedAt?->format('Y-m-d H:i:s'), $post->teaserMediaId, array_map(static fn (PostTranslation $t): array => [$t->locale, $t->title, $t->slug, $t->excerpt, hash('sha256', $t->bodyMarkdown), $t->seoTitle, $t->metaDescription, $t->noindex, $t->nofollow, ...(null === $t->teaserCaption ? [] : [$t->teaserCaption])], $translations)]));
    }

    private function atomically(callable $work): void
    {
        $this->pages->run(fn () => $this->lock->run(fn () => $this->transaction->runWriting(function () use ($work): void {
            $this->pages->fence();
            $work();
        })));
    }
}
