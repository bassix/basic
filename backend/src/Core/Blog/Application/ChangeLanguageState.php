<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\LanguageState;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\LanguageTransitions;
use App\Core\Blog\Domain\LegacyLanguageStates;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Snapshot;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\PermissionRoles;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\PageContentLifecycle;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Uid\Uuid;

/**
 * The transition service of the per-language states (R-32-30 to R-32-33). A change takes the page lock, a writing
 * transaction and the transition table; everything not in the table answers 422. The first change of a content on the
 * legacy model writes the derived rows of all its languages first, so no other language changes its public behaviour.
 * Pages and posts use the same table and rows. Publishing copies the current draft snapshot into a new published snapshot; the working copy is never public.
 */
final readonly class ChangeLanguageState
{
    public function __construct(
        private BlogRepository $blog,
        private LanguageStateStore $states,
        private LanguageSnapshots $snapshots,
        private Transaction $transaction,
        private MediaWriteLock $lock,
        private PageContentLifecycle $pages,
        private Clock $clock,
        private AuthorizationCheckerInterface $authorization,
        private PublicationMediaReadiness $mediaReadiness,
        private CurrentActor $actor,
        private LoggerInterface $securityLogger,
        private ReleasePublicationMedia $releaseMedia,
        private PublicationImages $publicationImages,
        private PermissionRoles $permissions,
        private SiteLanguages $languages = new SiteLanguages(),
        private ?ContentModel $model = null,
        private ?PublicPostAddresses $addresses = null,
        private ?PostPublication $publication = null,
    ) {
    }

    public function change(string $contentId, string $locale, string $to, ?string $publishAt, ?int $version, mixed $releaseMedia = null, ?string $listingId = null): void
    {
        try {
            BlogContent::uuid($contentId);
        } catch (\InvalidArgumentException) {
            throw new NotFoundHttpException();
        }

        if (!\in_array($locale, BlogContent::LOCALES, true) || !$this->languages->allows($locale)) {
            throw new NotFoundHttpException();
        }
        $target = LanguageStatus::tryFrom($to) ?? $this->invalid('to', 'invalid');

        if (null !== $releaseMedia && !in_array($target, [LanguageStatus::Published, LanguageStatus::Scheduled], true)) {
            $this->invalid('releaseMedia', 'unexpected');
        }
        $versions = null === $releaseMedia ? [] : $this->releaseMedia->input($releaseMedia);
        $names = null === $releaseMedia ? [] : $this->releaseMedia->names($releaseMedia);
        $at = null === $publishAt ? null : $this->time($publishAt);

        if ($at instanceof \DateTimeImmutable && LanguageStatus::Scheduled !== $target) {
            $this->invalid('publishAt', 'unexpected');
        }
        $this->pages->run(fn () => $this->lock->run(function () use ($contentId, $locale, $target, $at, $version, $versions, $names, $listingId): void {
            $post = $this->blog->post($contentId) ?? throw new NotFoundHttpException();

            if (null !== $listingId && ('post' !== $post->kind || !$this->pages->supportsPostPlacement() || !in_array($target, [LanguageStatus::Published, LanguageStatus::Scheduled], true))) {
                $this->invalid('listingId', 'unexpected');
            }
            $write = fn () => $this->transaction->runWriting(function () use ($post, $locale, $target, $at, $version, $versions, $names): void {
                $this->pages->fence();
                $this->apply($post, $locale, $target, $at, $version, $versions, names: $names);
            });

            if ($this->publication instanceof PostPublication && in_array($target, [LanguageStatus::Published, LanguageStatus::Scheduled], true) && $this->authorization->isGranted(LanguageTransitions::PUBLISH)) {
                $this->publication->run($post, $this->blog->postTranslations($contentId), $listingId, $write);
            } else {
                $write();
            }
        }));
    }

    /** One change inside the caller's lock and writing transaction.
     * @param array<string, int>              $releaseMedia
     * @param list<array<string, mixed>>|null $references
     * @param array<string, string>           $names        what the person was shown for the media this releases; a
     *                                                      schedule keeps them in its plan (#2596)
     *
     * @throws Rejected 422 for a transition the table does not allow or a missing working copy, 409 for a stale version
     * @throws AccessDeniedException without the action the transition needs */
    public function apply(Post $post, string $locale, LanguageStatus $to, ?\DateTimeImmutable $publishAt, ?int $version, array $releaseMedia = [], ?array $references = null, bool $replaceSchedule = false, array $names = []): void
    {
        if ($post->trashed || $this->blog->isTrashed($post->id)) {
            throw new Rejected(Rejection::StateConflict);
        }
        $this->pages->remember($post->id);
        $this->addresses?->remember($post->id);
        $translations = $this->blog->postTranslations($post->id);
        $legacy = [] === $this->states->states($post->id); // the strip read derived states at version 0; materialising stores them at version 1
        $states = $this->materialise($post, $translations);
        $current = $states[$locale] ?? null;
        $currentVersion = $legacy && null !== $version ? 0 : ($current->version ?? 0);
        $from = $current instanceof LanguageState ? $current->status : LanguageStatus::Absent;

        if (null !== $version && $version !== $currentVersion) {
            throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $currentVersion]);
        }

        if (!LanguageTransitions::allowed($from, $to) && !($replaceSchedule && LanguageStatus::Scheduled === $from && LanguageStatus::Scheduled === $to)) {
            $this->invalid('to', 'transition_not_allowed');
        }
        $action = LanguageTransitions::action($from, $to);

        if (LanguageTransitions::WRITE !== $action && !$this->authorization->isGranted($action)) {
            throw new AccessDeniedException();
        }
        $now = $this->clock->now();
        $draftId = $current?->draftSnapshotId;
        $draft = null;

        if (\in_array($to, [LanguageStatus::Draft, LanguageStatus::Scheduled, LanguageStatus::Published], true)) {
            $t = array_find($translations, static fn (PostTranslation $row): bool => $row->locale === $locale) ?? $this->invalid('to', 'no_translation');
            $existing = null === $draftId ? null : $this->states->snapshot($draftId);
            $fresh = $this->snapshots->capture($post, $t, 'draft');

            if ($existing instanceof Snapshot && $existing->digest === $fresh->digest) {
                $draft = $existing;
            } else {
                $this->states->addSnapshot($fresh);
                $draft = $fresh;
            }
            $draftId = $draft->id;
        }
        $publishedId = null;
        $publishedAt = null;

        if (in_array($to, [LanguageStatus::Published, LanguageStatus::Scheduled], true)) {
            $references ??= $draft instanceof Snapshot ? $this->publicationImages->references($post, [$draft->translation()], $draft->blockObjects())['references'] : [];
            $referencedIds = $draft instanceof Snapshot ? array_keys($this->publicationImages->uses($post, [$draft->translation()], $draft->blockObjects())) : [];
            $this->releaseMedia->apply($releaseMedia, $references, LanguageStatus::Scheduled === $to, referencedIds: $referencedIds, names: $names);
        }

        if (LanguageStatus::Scheduled === $to) {
            if (!$publishAt instanceof \DateTimeImmutable || $publishAt <= $now) {
                $this->invalid('publishAt', 'not_in_future');
            }
            $this->mediaReadiness->assertReady(new Post($post->id, $post->categoryIds, 'published', $publishAt, $draft?->teaserMediaId, $post->version, $post->tagIds, $post->updatedAt, $post->kind), [($draft ?? $this->invalid('to', 'no_translation'))->translation()], $draft->blockObjects(), array_keys($releaseMedia), $references);
        } elseif (LanguageStatus::Published === $to && $draft instanceof Snapshot) {
            $this->mediaReadiness->assertReady(new Post($post->id, $post->categoryIds, 'published', $now, $draft->teaserMediaId, $post->version, $post->tagIds, $post->updatedAt, $post->kind), [$draft->translation()], $draft->blockObjects(), references: $references);
            $kept = LanguageStatus::Published === $from && null !== $current?->publishedSnapshotId ? $this->states->snapshot($current->publishedSnapshotId) : null;

            if ($kept instanceof Snapshot && $kept->digest === $draft->digest) {
                $publishedId = $kept->id;
            } else {
                $published = $draft->as('published', Uuid::v7()->toRfc4122(), $now, $this->actor->id());
                $this->states->addSnapshot($published);
                $publishedId = $published->id;
            }
            $publishedAt = LanguageStatus::Published === $from ? ($current->publishedAt ?? $now) : $now;
        }
        $draftId = \in_array($to, [LanguageStatus::NotPlanned, LanguageStatus::Absent], true) ? null : $draftId;
        $next = $current?->with($to, $draftId, $publishedId, LanguageStatus::Scheduled === $to ? $publishAt : null, $publishedAt) ?? new LanguageState($post->id, $locale, $to, $draftId, $publishedId, LanguageStatus::Scheduled === $to ? $publishAt : null, $publishedAt);

        if (LanguageStatus::Scheduled === $to && [] !== $releaseMedia) {
            $kept = array_intersect_key($names, $releaseMedia);
            $next = new LanguageState($next->contentId, $next->locale, $next->status, $next->draftSnapshotId, $next->publishedSnapshotId, $next->publishAt, $next->publishedAt, $next->version, ['ids' => array_keys($releaseMedia), 'actor' => $this->actor->id() ?? throw new AccessDeniedException()] + ([] === $kept ? [] : ['names' => $kept]));
        }
        $this->states->save($next);

        if (LanguageStatus::Published === $to && $draft instanceof Snapshot) {
            $this->addresses?->claim($post->id, [$draft->translation()]);
        }
        $this->snapshots->prune($next);
        $this->states->syncPost($post->id, $now);
        $this->audit($post->id, $locale, $from->value, $to->value, $this->actor->id());
    }

    /** Promotes every scheduled language whose time has come with the draft as it is now (R-32-32); safe to run twice and from two workers.
     * @phpstan-impure
     *
     * @return int languages published */
    public function promoteDue(): int
    {
        $count = 0;

        foreach ($this->states->due($this->clock->now()) as $due) {
            // Staged by the content upgrade and not committed: the live rows still decide, the scheduler must not write blog_post for them.
            if ($this->model instanceof ContentModel && $this->model->hidesStates($due['contentId'])) {
                continue;
            }
            $count += $this->promoteScheduled($due);
        }

        return $count;
    }

    /** A save that removes the text of a language writes the row as absent (R-32-63): the same audit event as the transition. */
    public function removed(string $contentId, string $locale, LanguageStatus $from): void
    {
        $this->audit($contentId, $locale, $from->value, LanguageStatus::Absent->value, $this->actor->id());
    }

    /** Initialise a disjoint group of legacy translations from its own working copy.
     * @param list<PostTranslation> $translations */
    public function initialise(Post $post, array $translations): void
    {
        $derived = LegacyLanguageStates::derive($post->status, $post->publishedAt, array_map(static fn (PostTranslation $row): string => $row->locale, $translations), $this->clock->now());

        foreach ($translations as $t) {
            $status = $derived[$t->locale];
            $draft = $this->snapshots->capture($post, $t, 'draft');
            $this->states->addSnapshot($draft);
            $published = LanguageStatus::Published === $status ? $draft->as('published', Uuid::v7()->toRfc4122(), $post->publishedAt ?? $this->clock->now(), null) : null;

            if ($published instanceof Snapshot) {
                $this->states->addSnapshot($published);
            }
            $this->states->save(new LanguageState($post->id, $t->locale, $status, $draft->id, $published?->id, LanguageStatus::Scheduled === $status ? $post->publishedAt : null, LanguageStatus::Published === $status ? $post->publishedAt : null));
            $this->audit($post->id, $t->locale, 'legacy', $status->value, $this->actor->id());
        }
    }

    /** @param array{contentId: string, locale: string} $due */
    private function promoteScheduled(array $due): int
    {
        $version = null;

        try {
            return (int) $this->pages->run(function () use ($due, &$version): int {
                return $this->lock->run(function () use ($due, &$version): int {
                    $state = $this->states->states($due['contentId'])[$due['locale']] ?? null;

                    if (!$state instanceof LanguageState || LanguageStatus::Scheduled !== $state->status || !$state->publishAt instanceof \DateTimeImmutable || $state->publishAt > $this->clock->now() || null === $state->draftSnapshotId || !$this->states->snapshot($state->draftSnapshotId) instanceof Snapshot) {
                        return 0;
                    }
                    $version = $state->version;

                    $post = $this->blog->post($due['contentId']);

                    if (!$post instanceof Post || !$this->publication instanceof PostPublication || $post->trashed || $this->blog->isTrashed($post->id)) {
                        return $this->transaction->runWriting(fn (): int => $this->promote($due));
                    }
                    $count = 0;
                    $this->publication->run($post, $this->blog->postTranslations($post->id), null, function () use ($due, &$count): void {
                        $count = $this->transaction->runWriting(fn (): int => $this->promote($due));
                    });

                    return $count;
                });
            });
        } catch (Rejected $error) {
            if (Rejection::Validation !== $error->reason) {
                throw $error;
            }
            $this->states->resetAfterRollback();
            // Rollback also invalidates the page catalog fence. Record failure in a new route scope and transaction.
            $code = $error->violations[0]['code'] ?? $error->reason->value;
            $this->pages->run(fn () => $this->lock->run(fn () => $this->transaction->runWriting(function () use ($due, $code, $version): void {
                $state = $this->states->states($due['contentId'])[$due['locale']] ?? null;

                // An editor may have changed this language after rollback and before this new lock scope.
                if ($state instanceof LanguageState && !$this->blog->isTrashed($state->contentId) && LanguageStatus::Scheduled === $state->status && $state->version === $version) {
                    $this->pages->fence();
                    $this->states->save($state->with(LanguageStatus::Draft, $state->draftSnapshotId, null, null, null, publishFailure: $code));
                    $this->states->syncPost($state->contentId, $this->clock->now());
                    $this->transaction->afterCommit(fn () => $this->securityLogger->warning('Scheduled publication refused.', ['event' => 'content_publication_failed', 'contentId' => $state->contentId, 'locale' => $state->locale, 'code' => $code]));
                }
            })));

            return 0;
        }
    }

    /** @param array{contentId: string, locale: string} $due */
    private function promote(array $due): int
    {
        $this->pages->fence();
        $now = $this->clock->now();
        $state = $this->states->states($due['contentId'])[$due['locale']] ?? null;
        $draft = $state instanceof LanguageState && null !== $state->draftSnapshotId ? $this->states->snapshot($state->draftSnapshotId) : null;

        if (!$state instanceof LanguageState || LanguageStatus::Scheduled !== $state->status || !$state->publishAt instanceof \DateTimeImmutable || $state->publishAt > $now || !$draft instanceof Snapshot) {
            return 0;
        }
        $post = $this->blog->post($state->contentId) ?? throw new NotFoundHttpException();

        if ($post->trashed || $this->blog->isTrashed($post->id)) {
            return 0;
        }
        $post = new Post($post->id, $post->categoryIds, $post->status, $post->publishedAt, $draft->teaserMediaId, $post->version, $post->tagIds, $post->updatedAt, $post->kind);
        $references = $this->publicationImages->references($post, [$draft->translation()], $draft->blockObjects())['references'];

        if (null !== $state->releasePlan && [] !== $state->releasePlan['ids']) {
            $actor = $state->releasePlan['actor'];

            if (!$this->permissions->allowsAccount($actor, LanguageTransitions::PUBLISH)) {
                $this->invalid('releaseMedia', 'release_not_permitted');
            }
            $uses = $this->publicationImages->uses($post, [$draft->translation()], $draft->blockObjects());
            $referencedIds = array_keys($uses);
            $pending = $this->publicationImages->describe(array_intersect_key($uses, array_flip($state->releasePlan['ids'])));
            $ids = array_column($pending['references'], 'id');

            if ([] !== $ids && !$this->permissions->allowsAccount($actor, 'media.publish')) {
                $this->invalid('releaseMedia', 'release_not_permitted');
            }
            // The names are the ones the plan holds: what the person who scheduled was shown, and nothing newer.
            $this->releaseMedia->apply(array_fill_keys($ids, null), $references, actor: $actor, referencedIds: $referencedIds, names: $this->releaseMedia->planned($state->releasePlan['names'] ?? null, $ids));
        }
        $this->mediaReadiness->assertReady(new Post($post->id, $post->categoryIds, 'published', $now, $draft->teaserMediaId, $post->version, $post->tagIds, $post->updatedAt, $post->kind), [$draft->translation()], $draft->blockObjects(), references: $references);
        $published = $draft->as('published', Uuid::v7()->toRfc4122(), $now, null);
        $this->states->addSnapshot($published);
        $next = $state->with(LanguageStatus::Published, $draft->id, $published->id, null, $state->publishAt);
        $this->states->save($next);
        $this->snapshots->prune($next);
        $this->states->syncPost($state->contentId, $now);
        $this->audit($state->contentId, $state->locale, LanguageStatus::Scheduled->value, LanguageStatus::Published->value, null);

        return 1;
    }

    /** Writes the derived rows of a content that is still on the legacy model (R-32-82); a content with rows is returned as it is.
     * @param list<PostTranslation> $translations
     *
     * @return array<string, LanguageState> */
    private function materialise(Post $post, array $translations): array
    {
        $states = $this->states->states($post->id);

        if ([] !== $states) {
            return $states;
        }
        $this->initialise($post, $translations);

        return $this->states->states($post->id);
    }

    private function audit(string $contentId, string $locale, string $from, string $to, ?string $actorId): void
    {
        $this->transaction->afterCommit(fn () => $this->securityLogger->info('Content language state changed.', ['event' => 'content_language_state', 'result' => 'success', 'actorId' => $actorId ?? 'scheduler', 'contentId' => $contentId, 'locale' => $locale, 'from' => $from, 'to' => $to]));
    }

    private function time(string $at): \DateTimeImmutable
    {
        if (1 !== preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/D', $at) || false === strtotime($at)) {
            $this->invalid('publishAt', 'invalid');
        }

        return new \DateTimeImmutable($at)->setTimezone(new \DateTimeZone('UTC'));
    }

    private function invalid(string $field, string $code): never
    {
        throw new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => $code]]);
    }
}
