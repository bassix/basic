<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\TaxonomyRepository;
use App\Core\Blog\Application\TaxonomySlugs;
use App\Core\Blog\Application\VisibilityPeriodInput;
use App\Core\Blog\Application\WriteBlog;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermTranslation;
use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageContentLifecycle;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\PostPlacement;
use App\Core\Site\Application\ReservedPaths;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\String\Slugger\AsciiSlugger;

/**
 * Loads a demo set (fixtures/demo/<set>/ of the starter or fixtures/project/<set>/ of a build-out, see DemoSet) into the Pages structure: contents (pages and posts), the header
 * and footer entries, Groups, the News listing and the images. Without overwrite it is additive and a second run changes
 * nothing. Overwrite updates matching identities, writes the target structure, then prunes obsolete owned records.
 * Operator children retain matching parents; children of obsolete nodes move up during pruning. Accounts
 * are never created or changed; assignment activity may refer to existing eligible staff. Unkeyed media stay untouched.
 */
final readonly class SetDemo
{
    private const string FOOTER = 'nav:footer';

    /** Stands in for the library ID of a `{{media:<name>}}` while the blocks are checked before the import. */
    private const string STAND_IN = '00000000-0000-4000-8000-000000000000';

    public function __construct(
        private BlogRepository $blog,
        private WriteBlog $writeBlog,
        private EntityManagerInterface $entities,
        private Trees $trees,
        private PageStore $pages,
        private NavigationStore $entries,
        private PageContentLifecycle $pageContent,
        private PageRoutes $routes,
        private NavigationSeeder $seed,
        private MediaWriteLock $lock,
        private DemoMedia $media,
        private Clock $clock,
        private Transaction $transaction,
        private SiteRepository $site,
        private DemoSetOperator $operator,
        private DemoSetReport $report,
        private BlockCatalog $catalog,
        private BlockValidator $blockValidator,
        private BlockStore $blockStore,
        private DemoDocumentLinks $documents,
        private DemoActivity $activity,
        private TaxonomyRepository $taxonomy,
        private TaxonomySlugs $slugs,
        #[Autowire('%kernel.project_dir%/../fixtures/demo')]
        private string $directory,
        #[Autowire('%kernel.project_dir%/../fixtures/project')]
        private string $projectDirectory = '',
        private ReservedPaths $reserved = new ReservedPaths(),
        #[Autowire('%app.content_model%')]
        private string $contentModel = 'v3',
        private ?V4SetDemo $v4 = null,
        private ?\App\Core\Site\Application\ShareImages $shareImages = null,
        private SetLanguages $languages = new SetLanguages(),
        private ?PostPlacement $placement = null,
        private ?ModuleGate $modules = null,
    ) {
    }

    public function known(string $name): bool
    {
        return null !== $this->root($name);
    }

    /**
     * Where a set lives: a build-out set under fixtures/project/<name>/ wins over a starter demo set of the same name under
     * fixtures/demo/<name>/ (so a later starter set can never break a build-out); null when neither exists.
     */
    public function root(string $name): ?string
    {
        foreach (['project' => $this->projectDirectory, 'demo' => $this->directory] as $root) {
            if ('' !== $root && DemoSet::exists($root, $name)) {
                return $root;
            }
        }

        return null;
    }

    /** Whether a build-out set hides a starter demo set of the same name. */
    public function shadows(string $name): bool
    {
        return '' !== $this->projectDirectory && DemoSet::exists($this->projectDirectory, $name) && DemoSet::exists($this->directory, $name);
    }

    /** @return list<string> */
    public function notices(string $name): array
    {
        $messages = [...$this->report->notices($name), ...$this->report->replacements($name)];

        if ('v4' !== $this->contentModel || !$this->v4 instanceof V4SetDemo) {
            return $messages;
        }

        DemoSet::read($this->root($name) ?? throw new \InvalidArgumentException('Unknown demo set.'), $name);

        return [...$messages, ...$this->v4->notices()];
    }

    /** @return string `loaded`, `replaced` or `unchanged` (a receipt exists and overwrite was not requested) */
    public function load(string $name, bool $overwrite, bool $noActivity = false): string
    {
        $set = DemoSet::read($this->root($name) ?? throw new \InvalidArgumentException('Unknown demo set.'), $name, $noActivity);

        return $this->loadSet($set, $overwrite);
    }

    /** Both command dispatch and generated-set tests use the same validated reader and selected writer. */
    public function loadSet(DemoSet $set, bool $overwrite): string
    {
        $this->report->reset($set->name);
        $set->assertBlockTypes($this->catalog);
        $this->operator->validate($set);

        if ('v4' !== $this->contentModel) {
            // A set that is loaded already and not overwritten is left as it is; every other run replaces what the set owns,
            // and the check before it asks with the same word.
            $this->activity->validate($set, null, $overwrite || null === $this->entities->find(FixtureLoad::class, $set->receipt));
        }

        $this->assertSettings($set);
        $this->assertConsistency($set);

        if ([] !== $set->existingBlogPosts($this->clock->now())) {
            if (true !== $this->modules?->isActive(ModuleRegistry::BLOG)) {
                throw new BlogUnavailable('Enable the Blog module to load these posts');
            }

            if ('v4' === $this->contentModel) {
                $this->v4?->blogListing();
            } else {
                $this->blogListing();
            }
        }

        if ('v4' === $this->contentModel) {
            try {
                $this->assertTerms($set);
            } catch (\InvalidArgumentException $error) {
                throw new \RuntimeException('A record of the demo set is invalid (' . $error->getMessage() . '); nothing was changed.', $error->getCode(), previous: $error);
            }

            return ($this->v4 ?? throw new \LogicException('Missing v4 set writer.'))->load($set, $overwrite, $this->blocksForModel(...), function (bool $remove, array $images, array $pages) use ($set, $overwrite): void {
                if ($remove) {
                    $this->termRecords()->prune($set);
                    $this->activity->prune($set, $images, $pages);

                    return;
                }
                $this->terms($set);
                $this->activity->lists($set, $images, $pages);
                $this->transaction->runWriting(function () use ($set, $images, $pages): void {
                    $this->activity->load($set, true, $images, $pages);
                });
                $this->operator->apply($set, $overwrite);
                $this->contentSettings($set);
            });
        }

        foreach ($set->contents as $content) {
            if ('post' === $content['kind'] && isset($set->blocks[$content['id']])) {
                throw new \InvalidArgumentException('Structured post blocks require content model v4.');
            }
        }
        $receipt = null !== $this->entities->find(FixtureLoad::class, $set->receipt);

        if ($receipt && !$overwrite) {
            return 'unchanged';
        }
        $now = $this->clock->now();
        $this->assertRecords($set, $now);
        $this->assertNoConflict($set);
        $this->assertBlocks($set, $now);
        $this->media->validate($set);
        $this->assertRoutesFree($set);

        if (!$receipt && !$overwrite && $this->owns($set)) {
            throw new \RuntimeException('Records of this demo set exist without a completed import; use --overwrite.');
        }
        $replaced = $receipt || $this->owns($set);
        $owned = $this->ownedMedia($set);
        $this->media->assertKeysFree($set, $overwrite, $owned);
        $prune = new SetPrune(
            $this->entities,
            $this->trees,
            $this->pages,
            $this->entries,
            $this->blog,
            $this->writeBlog,
            $this->routes,
            $this->lock,
            $this->transaction,
        );
        $blogKeys = array_column($set->existingBlogPosts($now), 'id');
        $target = $prune->target($set, $this->plan($set, null), $blogKeys);
        $prune->preflight($set, $target);

        $progress = new DemoSetProgress($set->name);

        try {
            $progress->start('completion receipt removal');
            $this->entities->getConnection()->delete('fixture_load', ['id' => $set->receipt]);
            $this->entities->clear();
            $progress->start('navigation seed');
            $this->seed->seed();

            $progress->start('ownership records');
            $prune->stage($set, $target);
            $progress->start('media');
            $images = $this->media->ensure($set, $overwrite, $owned);
            $progress->start('taxonomy');
            $this->terms($set);
            $progress->start('newsletter lists');
            $this->activity->lists($set, $images);
            $progress->start('content and activity');
            $this->content($set, $images, $now);
            $progress->start('header and footer structure');
            $this->structure($set, $blogKeys);
            $progress->start('seed visibility and home');
            $this->hideSeeded($set);
            $this->designateHome($set, $overwrite);
            $progress->start('operator');
            $this->operator->apply($set, $overwrite);
            $progress->start('content settings');
            $this->contentSettings($set);
            $progress->start('obsolete records prune');
            $prune->finish($set, $target);
            $this->termRecords()->prune($set);
            $this->activity->prune($set, $images);
            $this->media->prune($set, $images);
            $progress->start('completion receipt');
            $this->entities->persist(new FixtureLoad($set->receipt));
            $this->entities->flush();
        } catch (\Throwable $error) {
            throw $progress->failed($error);
        }

        return $replaced ? 'replaced' : 'loaded';
    }

    /** The v4 writer reuses the set's block and placeholder validation, including project types.
     * @param array<string, string> $images
     * @param array<string, string> $pages
     *
     * @return list<\App\Core\Content\Domain\Block> */
    public function blocksForModel(DemoSet $set, string $key, string $id, array $images, \DateTimeImmutable $now, array $pages, bool $preflight): array
    {
        $raw = $set->blocks[$key] ?? FixtureTextBlocks::fromBodies(array_map(static fn (array $text): string => $text['body'], $set->texts[$key]));

        if (isset($set->blocks[$key]) && str_contains(json_encode($raw, \JSON_THROW_ON_ERROR), self::STAND_IN)) {
            throw new \RuntimeException('The blocks use a reserved ID value; nothing was changed.');
        }
        $raw = $this->withIds($set, $key, $raw);
        $resolved = $this->resolve($set, $raw, $images, $now, $pages);

        try {
            $blocks = $preflight ? $this->blockValidator->validateBeforeImport($id, 'page', $resolved) : $this->blockValidator->validateForSet($id, 'page', $resolved);
        } catch (Rejected $error) {
            throw new \RuntimeException($this->invalid($key, $error, $preflight), $error->getCode(), previous: $error);
        }

        if (!$preflight) {
            return $blocks;
        }

        foreach ($blocks as $index => $block) {
            $fields = $this->catalog->get($block->type)?->fields() ?? [];
            $this->assertMediaPlaceholders($fields, $block->shared, $key, $index, array_values($pages));

            foreach ($block->texts as $values) {
                $this->assertMediaPlaceholders($fields, $values, $key, $index, array_values($pages));
            }
        }

        return $blocks;
    }

    /** Foreign records with the same slug stop the load before anything is changed. */
    private function assertNoConflict(DemoSet $set): void
    {
        new SetContentSlugs($this->entities->getConnection())->validate($set);
    }

    /**
     * Builds every record of the set with the real constructors and the inputs the write uses (texts, SEO fields, slugs, labels,
     * Pages, navigation entries), so a title that is too long or a bad slug or label stops the load before anything is removed.
     */
    private function assertRecords(DemoSet $set, \DateTimeImmutable $now): void
    {
        $images = array_fill_keys($this->mediaNames($set), self::STAND_IN);

        try {
            foreach ($set->contents as $content) {
                $id = $set->uuid('content', $content['id']);
                [$from, $until] = VisibilityPeriodInput::read(DemoVisibilityPeriod::resolve($content, $now));
                $publishedAt = 'published' === $content['status'] ? DemoPublication::date($content, $now) : null;
                new Post(
                    $id,
                    [],
                    $content['status'],
                    $publishedAt,
                    null,
                    updatedAt: $now,
                    kind: $content['kind'],
                    visibleFrom: $from,
                    visibleUntil: $until,
                );

                foreach ($set->texts[$content['id']] as $locale => $text) {
                    new PostTranslation($set->uuid('translation', $content['id'] . ':' . $locale), $id, $locale, $text['title'], $text['slug'], $text['excerpt'], $this->placeholders($text['body'], $images), $text['seoTitle'], bodyOptional: isset($set->blocks[$content['id']]), teaserCaption: $text['teaserCaption'] ?? null);
                }
                $names = $this->names($set, $content['id'], []);
                new ManagedPage($set->uuid('page', $content['id']), $set->uuid('entry:' . NavigationEntry::TREE, $content['id']), 'page', $names[0], $names[1], $id);
            }

            $this->plan($set, null);

            $this->assertTerms($set);
        } catch (\InvalidArgumentException $error) {
            throw new \RuntimeException('A record of the demo set is invalid (' . $error->getMessage() . '); nothing was changed.', $error->getCode(), previous: $error);
        }
    }

    private function assertTerms(DemoSet $set): void
    {
        // The terms with the real constructors and slugs, so a bad name stops the load before anything is removed.
        foreach (['categories' => TaxonomyType::Category, 'tags' => TaxonomyType::Tag] as $collection => $kind) {
            foreach ($set->terms[$collection] as $key => $names) {
                new Term($set->uuid('term', $collection . ':' . $key), 0, $kind);

                foreach ($names as $locale => $name) {
                    $slug = new AsciiSlugger($locale)->slug($name)->lower()->toString();
                    new TermTranslation(
                        $set->uuid('term-translation', $collection . ':' . $key . ':' . $locale),
                        $set->uuid('term', $collection . ':' . $key),
                        $locale,
                        $name,
                        '' === $slug ? $key : $slug,
                        $kind,
                    );
                }
            }
        }
    }

    /**
     * The set against itself, with the ids, slugs and routes the write derives (#1276): a duplicate would fail only after the
     * removal. Unique slugs per language, unique node and member ids, one header listing per section (none in the footer) and
     * unique routes inside the header.
     */
    private function assertConsistency(DemoSet $set): void
    {
        $slugs = [];

        foreach ($set->contents as $content) {
            foreach ($set->texts[$content['id']] as $locale => $text) {
                if (isset($slugs[$locale][$text['slug']])) {
                    throw new \RuntimeException('The contents "' . $slugs[$locale][$text['slug']] . '" and "' . $content['id'] . '" use the same slug "' . $text['slug'] . '" in language ' . $locale . '; nothing was changed.');
                }
                $slugs[$locale][$text['slug']] = $content['id'];
            }
        }
        $contentIds = array_column($set->contents, 'id');
        $listings = [];

        foreach (['header' => $set->header, 'footer' => $set->footer] as $where => $nodes) {
            $seen = [];
            $walk = function (array $nodes) use (&$walk, &$seen, &$listings, $where, $contentIds): void {
                foreach ($nodes as $node) {
                    $id = (string) $node['id'];

                    if (isset($seen[$id])) {
                        throw new \RuntimeException('The ' . $where . ' has two nodes with the id "' . $id . '"; nothing was changed.');
                    }
                    $seen[$id] = true;

                    if ('page' === $node['type'] && !\in_array($node['content'] ?? null, $contentIds, true)) {
                        throw new \RuntimeException('The structure node "' . $id . '" names an unknown content target; nothing was changed.');
                    }

                    if ('listing' === $node['type']) {
                        if ('footer' === $where) {
                            throw new \RuntimeException('The footer node "' . $id . '" is a listing; listings belong in the header; nothing was changed.');
                        }
                        $section = (string) ($node['section'] ?? $node['listing'] ?? 'news');

                        if (isset($listings[$section])) {
                            throw new \RuntimeException('The header listings "' . $listings[$section] . '" and "' . $id . '" show the same section "' . $section . '"; nothing was changed.');
                        }
                        $listings[$section] = $id;

                        if (\in_array($id, $contentIds, true)) {
                            throw new \RuntimeException('The listing node "' . $id . '" has the id of a content of the set; nothing was changed.');
                        }
                    }
                    $walk(\is_array($node['children'] ?? null) ? array_values($node['children']) : []);
                }
            };
            $walk($nodes);

            // a listing member (a post of its section) gets an entry of its own with the id of the post
            if ('header' === $where) {
                foreach ($set->existingBlogPosts($this->clock->now()) as $post) {
                    if (isset($seen[$post['id']])) {
                        throw new \RuntimeException('A header node has the id of a Blog member post; nothing was changed.');
                    }
                }

                foreach ($set->contents as $content) {
                    if ('post' === $content['kind'] && isset($listings[$content['listing']], $seen[$content['id']])  ) {
                        throw new \RuntimeException('The header node "' . $content['id'] . '" has the id of a member post of the listing "' . $listings[$content['listing']] . '"; nothing was changed.');
                    }
                }
            }
        }

        try {
            $this->assertSetRoutes($set);
        } catch (\InvalidArgumentException $error) {
            $message = 'A record of the demo set is invalid (' . $error->getMessage() . '); nothing was changed.';

            throw new \RuntimeException($message, $error->getCode(), previous: $error);
        }

        foreach ($set->contents as $content) {
            if ('post' === $content['kind'] && !\in_array($content['listing'], ['blog', 'news'], true) && !isset($listings[$content['listing']])) {
                throw new \RuntimeException('A demo post names an unknown listing membership section; nothing was changed.');
            }
        }
    }

    /**
     * @param array<string, string> $labels
     *
     * @return array{enabled: true, slugs: array<string, array{slug: string, automatic: true}>, mode: string, depth: string}
     */
    private function groupAddress(array $labels): array
    {
        $slugs = [];

        foreach ($labels as $locale => $label) {
            $slugs[$locale] = ['slug' => new AsciiSlugger($locale)->slug($label)->lower()->toString(), 'automatic' => true];
        }

        return ['enabled' => true, 'slugs' => $slugs, 'mode' => 'redirect_first_child', 'depth' => 'first_level'];
    }

    /**
     * The blocks of the set against the registered catalog (core types and the `x-` types of the build-out) and the schema limits,
     * before anything is removed or written (#1268). An unregistered type is named; no value is echoed. Media are checked for their
     * shape here and for their existence when the blocks are written, after the import.
     */
    private function assertBlocks(DemoSet $set, \DateTimeImmutable $now): void
    {
        $seen = [];
        $pageIds = [];

        foreach ($this->plan($set, null) as $record) {
            if ($record['page'] instanceof ManagedPage) {
                $pageIds[] = $record['page']->id;
            }
        }

        foreach ($set->blocks as $contentId => $blocks) {
            if (str_contains(json_encode($blocks, \JSON_THROW_ON_ERROR), self::STAND_IN)) {
                throw new \RuntimeException('The blocks of the demo content ' . $contentId . ' use a reserved ID value. Nothing was changed.');
            }
            $blocks = $this->withIds($set, $contentId, $blocks);

            // block IDs are unique across the whole set: the store refuses a second page that owns the same ID, which would fail after the removal
            foreach ($blocks as $index => $block) {
                $id = \is_string($block['id'] ?? null) ? strtolower($block['id']) : '';

                if (isset($seen[$id])) {
                    throw new \RuntimeException('The block ' . $index . ' of the demo content ' . $contentId . ' reuses a block ID of the demo content ' . $seen[$id] . '. Nothing was changed.');
                }
                $seen[$id] = $contentId;
            }

            foreach ($blocks as $index => $block) {
                $type = $block['type'] ?? null;

                if (\is_string($type) && !$this->catalog->get($type) instanceof \App\Core\Content\Application\Blocks\BlockType) {
                    throw new \RuntimeException('Unknown block type "' . substr(preg_replace('/[^A-Za-z0-9-]/', '?', $type) ?? '', 0, 48) . '" in the blocks of the demo content ' . $contentId . ' (block ' . $index . '); is the build-out type registered? Nothing was changed.');
                }
            }

            try {
                // the same derived IDs the import will use; every media value must be a placeholder of the set (then it carries the stand-in)
                $checked = $this->blockValidator->validateBeforeImport($set->uuid('content', $contentId), 'page', $this->resolve($set, $blocks, array_fill_keys($this->mediaNames($set), self::STAND_IN), $now));
            } catch (Rejected $rejected) {
                throw new \RuntimeException($this->invalid($contentId, $rejected, true), $rejected->getCode(), previous: $rejected);
            }

            foreach ($checked as $index => $block) {
                $fields = $this->catalog->get($block->type)?->fields() ?? [];
                $this->assertMediaPlaceholders($fields, $block->shared, $contentId, $index, $pageIds);

                foreach ($block->texts as $values) {
                    $this->assertMediaPlaceholders($fields, $values, $contentId, $index, $pageIds);
                }
            }
        }
    }

    /**
     * A set refers to media only through `{{media:<name>}}` of its own images and to Pages only through `{{page:<content id>}}`:
     * a library or Page ID would exist on one installation only and could fail after the import, so it stops the load up front.
     *
     * @param list<\App\Core\Content\Domain\BlockField> $fields
     * @param array<array-key, mixed>                   $values
     * @param list<string>                              $pageIds the IDs of the Pages of the set
     */
    private function assertMediaPlaceholders(array $fields, array $values, string $contentId, int $index, array $pageIds): void
    {
        foreach ($fields as $field) {
            $value = $values[$field->name] ?? null;

            if (\App\Core\Content\Domain\BlockFieldKind::Media === $field->kind && null !== $value && self::STAND_IN !== $value) {
                throw new \RuntimeException('The block ' . $index . ' of the demo content ' . $contentId . ' names the media value "' . substr(preg_replace('/[^0-9a-f-]/', '?', \is_string($value) ? $value : '') ?? '', 0, 40) . '" in the field "' . $field->name . '"; a set may only use {{media:<name>}} of its own images. Nothing was changed.');
            }

            if (\App\Core\Content\Domain\BlockFieldKind::Page === $field->kind && null !== $value && !\in_array($value, $pageIds, true)) {
                throw new \RuntimeException('The block ' . $index . ' of the demo content ' . $contentId . ' names a Page ID in the field "' . $field->name . '"; a set may only use {{page:<content id>}} of its own contents. Nothing was changed.');
            }

            if (\App\Core\Content\Domain\BlockFieldKind::Items === $field->kind && \is_array($value)) {
                foreach ($value as $item) {
                    if (\is_array($item)) {
                        $this->assertMediaPlaceholders($field->items, $item, $contentId, $index, $pageIds);
                    }
                }
            }
        }
    }

    /**
     * A block without an ID gets a stable one of the set, so a reload and an overwrite keep the same blocks.
     *
     * @param list<array<array-key, mixed>> $blocks
     *
     * @return list<array<array-key, mixed>>
     */
    private function withIds(DemoSet $set, string $contentId, array $blocks): array
    {
        return array_map(fn (array $block, int $index): array => $block + ['id' => $set->uuid('block', $contentId . ':' . $index)], $blocks, array_keys($blocks));
    }

    private function invalid(string $contentId, Rejected $rejected, bool $early = false): string
    {
        $problems = array_map(static fn (array $violation): string => ($violation['field'] ?? '?') . ' ' . ($violation['code'] ?? '?'), $rejected->violations);

        return 'Invalid blocks in the demo content ' . $contentId . ': ' . implode(', ', $problems) . '.' . ($early ? ' Nothing was changed.' : '');
    }

    /** @return list<string> */
    private function mediaNames(DemoSet $set): array
    {
        return [...array_keys($set->images), ...array_keys($set->gallery), ...array_keys($set->archives)];
    }

    /**
     * The blocks with their `{{media:<name>}}` placeholders replaced by the library IDs and their `{{page:<content>}}`
     * placeholders by the ID of the Page of that content in this set (the Pages are created after the blocks).
     *
     * @param list<array<array-key, mixed>> $blocks
     * @param array<string, string>         $images
     * @param array<string, string>         $pageIds
     *
     * @return list<array<array-key, mixed>>
     */
    private function resolve(DemoSet $set, array $blocks, array $images, \DateTimeImmutable $now, array $pageIds = []): array
    {
        $json = (string) preg_replace_callback('/\{\{page:([a-z0-9-]+)\}\}/', fn (array $match): string => $pageIds[$match[1]] ?? ([] === $pageIds ? $this->pageId($set, $match[1]) : throw new \RuntimeException('A block refers to an unknown demo page.')), json_encode($blocks, \JSON_THROW_ON_ERROR));

        /** @var list<array<array-key, mixed>> $resolved */
        $resolved = json_decode($json, true, 32, \JSON_THROW_ON_ERROR);
        // Text by text: a link is only found in the Markdown itself, not in its JSON encoding.
        array_walk_recursive($resolved, function (mixed &$value) use ($images): void {
            if (\is_string($value)) {
                $value = $this->placeholders($value, $images);
            }
        });

        return array_map(static fn (array $block): array => DemoVisibilityPeriod::resolve($block, $now), $resolved);
    }

    /**
     * The routes the set would get, from the one route walker of the stored structure (`PageRoutes::project`) applied to the records
     * the write will create. Reserved words, routes taken inside the set and over-long routes stop the load, footer included.
     *
     * @return list<array{root: string, node: string, id: string, locale: string, path: string, page: ?ManagedPage, group: ?NavigationEntry}>
     */
    private function setRoutes(DemoSet $set): array
    {
        $plan = $this->plan($set, null);
        $trees = $names = $owners = [];

        foreach ($plan as $record) {
            $trees[$record['root']]['nodes'][] = ['id' => $record['entry']->id, 'parent' => $record['parent']];
            $trees[$record['root']]['entries'][$record['entry']->id] = $record['entry'];
            $names[$record['page']->id ?? $record['entry']->id] = $record['name'];

            if ($record['page'] instanceof ManagedPage) {
                $owners[$record['page']->ownerId] = $record['page'];
            }
        }
        $projection = PageRoutes::project(array_map(static fn (string $root, array $tree): array => ['id' => $root, 'nodes' => $tree['nodes'], 'entries' => $tree['entries']], array_keys($trees), $trees), $owners, $this->reserved);

        foreach ($projection['conflicts'] as $conflict) {
            $route = '/' . $conflict['locale'] . '/' . $conflict['path'];
            $what = 'reserved' === $conflict['reason'] ? 'A demo route (' . $route . ') is reserved' : ('taken' === $conflict['reason'] ? 'The route ' . $route . ' is used by both "' . ($names[$conflict['other'] ?? ''] ?? '?') . '" and "' . ($names[$conflict['id']] ?? '?') . '"' : 'A demo route (' . $route . ') is too long');

            throw new \RuntimeException($what . ' (set entry "' . ($names[$conflict['id']] ?? '?') . '"); nothing was changed.');
        }

        return $projection['routes'];
    }

    /** The set is checked against itself before the database is touched. */
    private function assertSetRoutes(DemoSet $set): void
    {
        $this->setRoutes($set);
    }

    /**
     * The routes of the set must be free before anything is removed or written: a collision later (after the content and
     * the media are committed) would leave a half-loaded demo.
     */
    private function assertRoutesFree(DemoSet $set): void
    {
        $own = [...$this->pageIds($set), ...$this->entryIds($set, NavigationEntry::TREE), ...$this->entryIds($set, self::FOOTER)];
        $own = [...$own, ...array_values(new V4SetRecords($this->entities->getConnection(), 'v3')->read($set))];
        $taken = [];

        foreach ($this->routes->paths() as $id => $locales) {
            if (!\in_array($id, $own, true)) {
                foreach ($locales as $locale => $path) {
                    $taken[$locale][$path] = true;
                }
            }
        }

        foreach ($this->setRoutes($set) as $route) {
            if (isset($taken[$route['locale']][$route['path']])) {
                throw new \RuntimeException('A demo route (/' . $route['locale'] . '/' . $route['path'] . ') is already in use by other content; nothing was changed.');
            }
        }
    }

    /**
     * Media that belongs to the set because a demo post of the set uses it as its image or in a gallery block: ownership comes from the IDs of the
     * set, never from the media key, which an operator can edit. Read before a replacement removes the posts.
     *
     * @return list<string>
     */
    private function ownedMedia(DemoSet $set): array
    {
        $owned = $this->media->created($set);

        foreach ($set->contents as $content) {
            $teaser = $this->blog->post($set->uuid('content', $content['id']))?->teaserMediaId;

            if (null !== $teaser) {
                $owned[] = $teaser;
            }

            // gallery images: the library IDs in the blocks of the set's own texts
            foreach ($this->blog->postTranslations($set->uuid('content', $content['id'])) as $translation) {
                if (false !== preg_match_all('/"id"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i', $translation->bodyMarkdown, $found)) {
                    array_push($owned, ...array_map(strtolower(...), $found[1]));
                }
            }
        }

        return $owned;
    }

    private function owns(DemoSet $set): bool
    {
        return array_any($set->contents, fn (array $content): bool => $this->blog->post($set->uuid('content', $content['id'])) instanceof Post);
    }

    /**
     * `{{media:<name>}}` in a text is the library ID of the imported image of that name (a gallery needs the IDs, which exist
     * only after the import). `{{document:<name>}}` is read by {@see DemoDocumentLinks}.
     *
     * @param array<string, string> $images
     */
    private function placeholders(string $body, array $images): string
    {
        $body = $this->documents->stored($body, $images, self::STAND_IN);

        return (string) preg_replace_callback('/\{\{media:([a-z0-9-]+)\}\}/', static fn (array $match): string => $images[$match[1]] ?? throw new \RuntimeException('A text refers to an unknown demo image.'), $body);
    }

    /** The ID the Page of a content of the set gets; a block refers to it as `{{page:<content id>}}`. */
    private function pageId(DemoSet $set, string $contentId): string
    {
        return array_any($set->contents, static fn (array $content): bool => $content['id'] === $contentId) ? $set->uuid('page', $contentId) : throw new \RuntimeException('A block refers to an unknown demo page.');
    }

    /** @param array<string, string> $images */
    private function content(DemoSet $set, array $images, \DateTimeImmutable $now): void
    {
        $this->pageContent->run(fn () => $this->lock->run(fn () => $this->transaction->runWriting(function () use ($set, $images, $now): void {
            $this->pageContent->fence();
            $slugs = new SetContentSlugs($this->entities->getConnection());
            $previous = [];

            foreach ($set->contents as $content) {
                $id = $set->uuid('content', $content['id']);
                $previous[$id] = array_column($this->blog->postTranslations($id), null, 'locale');
            }
            $slugs->prepare($set);

            $this->activity->load($set, true, $images);

            foreach ($set->contents as $content) {
                $id = $set->uuid('content', $content['id']);
                $published = 'published' === $content['status'];
                $publishedAt = $published ? DemoPublication::date($content, $now) : null;
                $image = $images[$content['id']] ?? null;
                $translations = [];

                foreach ($set->texts[$content['id']] as $locale => $text) {
                    $translations[] = new PostTranslation($set->uuid('translation', $content['id'] . ':' . $locale), $id, $locale, $text['title'], $text['slug'], $text['excerpt'], $this->placeholders($text['body'], $images), $text['seoTitle'], bodyOptional: isset($set->blocks[$content['id']]), teaserCaption: $text['teaserCaption'] ?? null);
                }
                $named = $set->texts[$content['id']];
                $kept = array_diff_key($this->languages->protectedValues($previous[$id]), $named);
                $translations = [...$translations, ...array_values($kept)];
                $this->report->replaced($set, $content['id'], array_keys($previous[$id]), array_keys($named));
                [$from, $until] = VisibilityPeriodInput::read(DemoVisibilityPeriod::resolve($content, $now));
                $this->blog->savePost(new Post($id, array_map(static fn (string $key): string => $set->uuid('term', 'categories:' . $key), $content['categories']), $content['status'], $publishedAt, $image, tagIds: array_map(static fn (string $key): string => $set->uuid('term', 'tags:' . $key), $content['tags']), updatedAt: $now, kind: $content['kind'], visibleFrom: $from, visibleUntil: $until), $translations);

                if (isset($set->blocks[$content['id']])) {
                    try {
                        $blocks = $this->withIds($set, $content['id'], $set->blocks[$content['id']]);
                        $incoming = $this->blockValidator->validateForSet($id, 'page', $this->resolve($set, $blocks, $images, $now));
                    } catch (Rejected $rejected) {
                        throw new \RuntimeException($this->invalid($content['id'], $rejected), $rejected->getCode(), previous: $rejected);
                    }
                } else {
                    $incoming = [];
                }
                $this->blockStore->replace($id, $this->languages->blocks($this->catalog, $this->blockStore->find($id), $incoming));
                $slugs->clearPreviousPublication($id, array_keys($kept));
            }
        })));
    }

    /**
     * Creates the categories and tags of the set (IDs derived from the set, names in every language) before the contents that
     * carry them. Matching identities and category placements survive replacement.
     */
    private function terms(DemoSet $set): void
    {
        $this->termRecords()->stage($set);

        if ([] === $set->terms['categories'] && [] === $set->terms['tags']) {
            return;
        }
        $this->pageContent->run(fn () => $this->lock->run(fn () => $this->trees->run(Term::TREE, function () use ($set): void {
            $this->pageContent->fence();
            $this->taxonomy->initialize();
            $position = 0;

            foreach ($this->blog->terms() as $term) {
                $position = max($position, $term->sortOrder);
            }

            foreach (['categories' => TaxonomyType::Category, 'tags' => TaxonomyType::Tag] as $collection => $kind) {
                foreach ($set->terms[$collection] as $key => $names) {
                    $id = $set->uuid('term', $collection . ':' . $key);

                    $previous = $this->blog->term($id);
                    $rows = [];

                    foreach ($names as $locale => $name) {
                        $slug = new AsciiSlugger($locale)->slug($name)->lower()->toString();
                        $rows[] = new TermTranslation(
                            $set->uuid('term-translation', $collection . ':' . $key . ':' . $locale),
                            $id,
                            $locale,
                            $name,
                            '' === $slug ? $key : $slug,
                            $kind,
                        );
                    }
                    $stored = array_column($this->blog->termTranslations($id), null, 'locale');
                    $kept = array_diff_key($this->languages->protectedValues($stored), $names);
                    $rows = $this->slugs->resolve([...$rows, ...array_values($kept)])['rows'];

                    $order = $previous->sortOrder ?? 0;

                    if (TaxonomyType::Category === $kind && !$previous instanceof Term) {
                        $this->trees->insertChild(Term::TREE, $id);
                        $order = ++$position;
                    }
                    $this->blog->saveTerm(new Term($id, $order, $kind), $rows);
                }
            }
        })));
    }

    private function termRecords(): DemoSetTermRecords
    {
        return new DemoSetTermRecords($this->entities, $this->blog, $this->trees, $this->pageContent, $this->lock);
    }

    private function blogListing(): ManagedPage
    {
        $listing = array_find($this->placement?->listings() ?? [], fn (ManagedPage $page): bool => ModuleRegistry::BLOG === $page->listing && $page->published && [] !== $this->trees->subtree(NavigationEntry::TREE, $page->ownerId));

        if (!$listing instanceof ManagedPage) {
            throw new BlogUnavailable('Restore the published Blog listing in the header to load these posts');
        }

        return $listing;
    }

    /** @param list<string> $blogKeys */
    private function placeBlogPosts(DemoSet $set, array $blogKeys): void
    {
        if ([] === $blogKeys) {
            return;
        }
        $placement = $this->placement ?? throw new \LogicException('Missing post placement.');
        $listing = $this->blogListing();

        foreach ($blogKeys as $key) {
            $pageId = $set->uuid('page', $key);
            $entryId = $set->uuid('entry:' . NavigationEntry::TREE, $key);
            $page = $this->pages->get($pageId);
            $placement->place(
                NavigationEntry::TREE,
                $listing->ownerId,
                $set->uuid('content', $key),
                $set->texts[$key],
                $page instanceof ManagedPage ? null : $this->pages->get($listing->id),
                $page,
                null,
                allowSuffix: false,
                newPageId: $pageId,
                newOwnerId: $entryId,
            );
        }
    }

    /** One tree per transaction: the header first, then the footer. The receipt follows all set writes.
     * @param list<string> $blogKeys */
    private function structure(DemoSet $set, array $blogKeys): void
    {
        $plan = $this->plan($set, $this->contactEntry());

        foreach ([NavigationEntry::TREE, self::FOOTER] as $root) {
            $this->pages->run(fn () => $this->trees->run($root, function () use ($root, $plan, $set, $blogKeys): void {
                $this->pages->fence();
                $publicBefore = $this->routes->paths(true);
                $contentBefore = $this->routes->contentIds();
                $existing = array_column($this->entries->entries($root), null, 'id');

                foreach ($plan as $record) {
                    if ($record['root'] === $root) {
                        $id = $record['entry']->id;

                        if ([] === $this->trees->subtree($root, $id)) {
                            $this->trees->insertChild($root, $id, $record['parent'], $record['before']);
                        } else {
                            $this->trees->moveSubtree($root, $id, $record['parent'], $record['before']);
                        }
                        $this->entries->save($this->languages->entry($record['entry'], $existing[$id] ?? null));

                        if ($record['page'] instanceof ManagedPage) {
                            $page = $record['page'];
                            $this->pages->save($this->languages->page($page, $this->pages->get($page->id)));
                        }
                    }
                }

                if (NavigationEntry::TREE === $root) {
                    $this->placeBlogPosts($set, $blogKeys);
                }
                $this->routes->paths(validateReserved: true);
                $this->routes->rememberChanges($publicBefore, $this->routes->paths(true), $contentBefore);
            }));
        }
    }

    /** The seeded Home and Blog entries of the header that the set replaces with its own navigation are hidden, never deleted. */
    private function hideSeeded(DemoSet $set): void
    {
        if ([] === $set->hide) {
            return;
        }
        $this->pages->run(fn () => $this->trees->run(NavigationEntry::TREE, function () use ($set): void {
            $this->pages->fence();
            $own = $this->entryIds($set, NavigationEntry::TREE);

            foreach ($this->entries->entries() as $entry) {
                $seeded = !\in_array($entry->id, $own, true) && $entry->visible && (
                    (\in_array('home', $set->hide, true) && 'page' === $entry->targetType && '' === $entry->targetValue)
                    || (\in_array('blog', $set->hide, true) && 'managed' === $entry->targetType && $this->isSeededBlog($entry->targetValue))
                );

                if ($seeded) {
                    $this->entries->save(new NavigationEntry($entry->id, $entry->labels, $entry->targetType, $entry->targetValue, false, $entry->newTab, $entry->address));
                    $this->withdrawEmptyListing($entry->targetType, $entry->targetValue);
                }
            }
        }));
    }

    /** A hidden seeded Blog listing without members would stay public, in the sitemap and the feed: it is unpublished. */
    private function withdrawEmptyListing(string $targetType, string $pageId): void
    {
        $page = 'managed' === $targetType ? $this->pages->get($pageId) : null;

        if ($page instanceof ManagedPage && 'listing' === $page->kind && [] === $page->members && $page->published) {
            $this->pages->save(new ManagedPage($page->id, $page->ownerId, $page->kind, $page->labels, $page->slugs, $page->contentId, $page->members, $page->listing, false, $page->version + 1, $page->includeSubListings));
        }
    }

    private function isSeededBlog(string $pageId): bool
    {
        $page = $this->pages->get($pageId);

        return $page instanceof ManagedPage && 'listing' === $page->kind && 'blog' === $page->listing && null === $page->contentId && 'blog' === ($page->slugs['en']['slug'] ?? null);
    }

    /** The start page of the set is what /<language> shows (Settings.homePageId); `"home": null` clears it on overwrite (#1181). */
    private function designateHome(DemoSet $set, bool $overwrite): void
    {
        $settings = $this->site->settings();

        if (!$settings instanceof \App\Core\Site\Domain\Settings || (null === $set->home && (!$overwrite || !$set->clearsHome))) {
            return;
        }
        $settings->changeHome(null === $set->home ? null : $set->uuid('page', $set->home));
        $this->site->saveSettings($settings);
    }

    private function contentSettings(DemoSet $set): void
    {
        if (!$set->settings instanceof DemoSetSettings) {
            return;
        }
        $settings = $this->site->settings();

        if (!$settings instanceof \App\Core\Site\Domain\Settings) {
            throw new \LogicException('Seed site settings before loading a set.');
        }
        $this->lock->run(function () use ($set, $settings): void {
            $key = $set->settings?->shareImage();

            if (null !== $key && !($this->shareImages?->usable($key, $settings->defaultLocale) ?? false)) {
                throw new \InvalidArgumentException('Set "' . $set->name . '": settings key "defaultShareImage" requires a released image with a rendition of at least 1200 by 630.');
            }
            $set->settings?->apply($settings);
            $this->site->saveSettings($settings);
        });
    }

    /** Run the settings mutators on a detached copy before media import or any other write. */
    private function assertSettings(DemoSet $set): void
    {
        if (!$set->settings instanceof DemoSetSettings && [] === $set->mediaItems()) {
            return;
        }
        $settings = $this->site->settings();

        if (!$settings instanceof \App\Core\Site\Domain\Settings) {
            throw new \RuntimeException('Seed site settings before loading a set; nothing was changed.');
        }
        $set->settings?->apply(clone $settings);
        $key = $set->settings?->shareImage();

        if (null === $key) {
            return;
        }
        $valid = false;

        if ($this->shareImages?->declared($key) ?? false) {
            $owned = array_find($set->mediaItems(), static fn (array $item): bool => $set->mediaKey($item['id']) === $key);

            if (null !== $owned) {
                [$width, $height] = \App\Core\Media\Infrastructure\GdConversion::dimensions($owned['file']);

                foreach (\App\Core\Media\Infrastructure\GdConversion::widths($width) as $size) {
                    if ($size >= 1200 && (int) round($height * $size / $width) >= 630) {
                        $valid = true;
                    }
                }
            } else {
                $valid = $this->shareImages->usable($key, $settings->defaultLocale);
            }
        }

        if (!$valid) {
            throw new \InvalidArgumentException('Set "' . $set->name . '": settings key "defaultShareImage" requires a declared public image with a rendition of at least 1200 by 630. Nothing was changed.');
        }
    }

    /** The built-in Contact entry of the seeded header: demo entries go before it, so Contact stays last. */
    private function contactEntry(): ?string
    {
        $entry = array_find($this->entries->entries(), static fn (NavigationEntry $entry): bool => 'page' === $entry->targetType && 'contact' === $entry->targetValue);

        return $entry?->id;
    }

    /**
     * Every record the structure creates, in write order: the entry, its place in the tree and its Page. The write replays this list and the
     * pre-flight checks it, so both see the same records (#1276). `$before` is the entry the top-level header entries go before.
     *
     * @return list<array{root: string, entry: NavigationEntry, parent: ?string, before: ?string, page: ?ManagedPage, name: string}>
     */
    private function plan(DemoSet $set, ?string $before): array
    {
        $plan = [];
        $placed = [];

        foreach ([[NavigationEntry::TREE, $set->header], [self::FOOTER, $set->footer]] as [$root, $nodes]) {
            foreach ($nodes as $node) {
                $this->planNode($set, $node, $root, null, NavigationEntry::TREE === $root ? $before : null, $placed, $plan);
            }
        }

        return $plan;
    }

    /**
     * @param array<string, mixed>                                                                                                  $node
     * @param array<string, ManagedPage>                                                                                            $placed contents that already have their Page: a second placement is an extra appearance
     * @param list<array{root: string, entry: NavigationEntry, parent: ?string, before: ?string, page: ?ManagedPage, name: string}> $plan
     */
    private function planNode(DemoSet $set, array $node, string $root, ?string $parent, ?string $before, array &$placed, array &$plan): void
    {
        $key = (string) $node['id'];
        $type = (string) $node['type'];
        $entryId = $set->uuid('entry:' . $root, $key);

        /** @var array<string, string> $labels */
        $labels = $node['labels'] ?? [];
        $visible = $node['visible'] ?? true;
        $page = null;

        if ('builtin' === $type) {
            $entry = new NavigationEntry($entryId, $labels, 'page', (string) $node['value']);
        } elseif ('group' === $type) {
            $entry = new NavigationEntry($entryId, $labels, 'group', '', true, false, $this->groupAddress($labels));
        } elseif ('page' === $type) {
            $contentId = (string) $node['content'];
            $pageId = $set->uuid('page', $contentId);

            if (isset($placed[$contentId])) {
                $entry = new NavigationEntry($entryId, $placed[$contentId]->labels, 'managed', $pageId, (bool) $visible);
            } else {
                [$names, $slugs] = $this->names($set, $contentId, $labels);
                $page = $placed[$contentId] = new ManagedPage($pageId, $entryId, 'page', $names, $slugs, $set->uuid('content', $contentId));
                $entry = new NavigationEntry($entryId, $names, 'managed', $pageId, (bool) $visible);
            }
        } elseif ('listing' === $type) {
            $pageId = $set->uuid('page', $key);
            $slugs = [];

            foreach ($labels as $locale => $label) {
                $own = $node['slugs'][$locale] ?? null;
                $slugs[$locale] = ['slug' => $own ?? new AsciiSlugger($locale)->slug($label)->lower()->toString(), 'automatic' => null === $own];
            }
            $section = (string) ($node['listing'] ?? 'news');
            $entry = new NavigationEntry($entryId, $labels, 'managed', $pageId);
            $members = $this->members($set, $entryId, (string) ($node['section'] ?? $section));
            $plan[] = ['root' => $root, 'entry' => $entry, 'parent' => $parent, 'before' => $before, 'page' => new ManagedPage($pageId, $entryId, 'listing', $labels, $slugs, null, array_column($members, 'pageId'), $section, true), 'name' => $key];

            foreach ($members as $member) {
                $plan[] = $member['record'];
            }

            return;
        } else {
            throw new \InvalidArgumentException('Unknown demo structure node.');
        }
        $plan[] = ['root' => $root, 'entry' => $entry, 'parent' => $parent, 'before' => $before, 'page' => $page, 'name' => $key];

        foreach ($node['children'] ?? [] as $child) {
            $this->planNode($set, $child, $root, $entryId, null, $placed, $plan);
        }
    }

    /**
     * One hidden child entry and Page per post of the listing's own section, newest first, below the listing.
     *
     * @return list<array{pageId: string, record: array{root: string, entry: NavigationEntry, parent: ?string, before: ?string, page: ?ManagedPage, name: string}}>
     */
    private function members(DemoSet $set, string $listingEntryId, string $section): array
    {
        $posts = $set->posts($section, $this->clock->now());
        $members = [];

        foreach ($posts as $post) {
            $entryId = $set->uuid('entry:' . NavigationEntry::TREE, $post['id']);
            $pageId = $set->uuid('page', $post['id']);
            [$names, $slugs] = $this->names($set, $post['id'], []);
            $members[] = ['pageId' => $pageId, 'record' => ['root' => NavigationEntry::TREE, 'entry' => new NavigationEntry($entryId, $names, 'managed', $pageId, visible: false), 'parent' => $listingEntryId, 'before' => null, 'page' => new ManagedPage($pageId, $entryId, 'page', $names, $slugs, $set->uuid('content', $post['id'])), 'name' => $post['id']]];
        }

        return $members;
    }

    /**
     * Page labels and route segments per language of the content; a label the structure does not give is the title.
     *
     * @param array<string, string> $labels
     *
     * @return array{0: array<string, string>, 1: array<string, array{slug: string, automatic: bool}>}
     */
    private function names(DemoSet $set, string $contentId, array $labels): array
    {
        $names = $slugs = [];

        foreach ($set->texts[$contentId] as $locale => $text) {
            $names[$locale] = $labels[$locale] ?? $text['title'];
            $slugs[$locale] = ['slug' => $text['slug'], 'automatic' => false];
        }

        return [$names, $slugs];
    }

    /** @return list<string> */
    private function entryIds(DemoSet $set, string $root): array
    {
        $ids = [];
        $walk = function (array $nodes) use (&$walk, &$ids, $set, $root): void {
            foreach ($nodes as $node) {
                $ids[] = $set->uuid('entry:' . $root, (string) $node['id']);
                $walk($node['children'] ?? []);
            }
        };
        $walk('header' === $root || NavigationEntry::TREE === $root ? $set->header : $set->footer);

        foreach ($set->contents as $content) {
            $ids[] = $set->uuid('entry:' . $root, $content['id']);
        }

        return $ids;
    }

    /** @return list<string> */
    private function pageIds(DemoSet $set): array
    {
        $ids = array_map(fn (array $content): string => $set->uuid('page', $content['id']), $set->contents);
        $walk = function (array $nodes) use (&$walk, &$ids, $set): void {
            foreach ($nodes as $node) {
                if ('listing' === ($node['type'] ?? null)) {
                    $ids[] = $set->uuid('page', (string) $node['id']);
                }
                $walk($node['children'] ?? []);
            }
        };
        $walk($set->header);
        $walk($set->footer);

        return $ids;
    }
}
