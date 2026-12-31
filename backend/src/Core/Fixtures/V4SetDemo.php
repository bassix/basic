<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Application\VisibilityPeriodInput;
use App\Core\Content\Application\BaseContentSeed;
use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Content\Application\ContentStore;
use App\Core\Content\Application\PagePaths;
use App\Core\Content\Application\PageStore;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\Content;
use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageContent;
use App\Core\Content\Domain\PagePath;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Content\Infrastructure\Persistence\EditorInput;
use App\Core\Content\Infrastructure\Persistence\EditorReads;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeStructure;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\ReservedPaths;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Application\StructureEntries;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\String\Slugger\AsciiSlugger;

/** One format, a writer selected by the compiled model. No legacy content writes.
 * @phpstan-import-type Content from DemoSet as SetContent
 */
final class V4SetDemo
{
    private const string STAND_IN = '00000000-0000-4000-8000-000000000000';

    /** @var array<string,string> */
    private array $messages = [];

    public function __construct(
        private readonly Connection $db,
        private readonly V4SetRecords $ownership,
        private readonly ContentStore $contents,
        private readonly PageStore $pages,
        private readonly TrustedPageWriter $writer,
        private readonly StructureEntries $structure,
        private readonly NavigationStore $entries,
        private readonly NavigationSeeder $seed,
        private readonly DemoMedia $media,
        private readonly MediaWriteLock $lock,
        private readonly Clock $clock,
        private readonly SiteRepository $site,
        private readonly ReservedPaths $reserved,
        private readonly SiteLanguages $languages,
        private readonly PagePaths $paths,
        private readonly V4PageRows $pageRows,
        private readonly V4PostActivity $postActivity,
        #[Autowire('%app.default_locale%')]
        private readonly string $defaultLocale,
        #[Autowire(service: 'app.content.public_blocks')]
        private readonly PublicBlocks $publicBlocks,
        private readonly Trees $trees,
        private readonly BlockStore $blockStore,
        private readonly BlockCatalog $catalog,
        private readonly SetLanguages $setLanguages,
        private readonly DemoSetReport $report,
        private readonly DemoActivity $activity,
        private readonly Transaction $transaction,
        private readonly LoggerInterface $securityLogger,
    ) {
    }

    /** @param callable(DemoSet,string,string,array<string,string>,\DateTimeImmutable,array<string,string>,bool):list<Block> $blocks
     * @param callable(bool, array<string, string>, array<string, string>):void $independent */
    public function load(DemoSet $set, bool $overwrite, callable $blocks, callable $independent): string
    {
        $this->messages = [];
        $written = false;
        $progress = new DemoSetProgress($set->name);
        $context = 'set ' . $set->name;
        $receiptId = strlen($set->receipt) <= 64 ? $set->receipt : 'v4-set-' . substr(hash('sha256', $set->receipt), 0, 40);
        $receipt = false !== $this->db->fetchOne('SELECT id FROM fixture_load WHERE id = ?', [$receiptId], [Types::STRING]);

        if ($receipt && [] === $this->ownership->read($set)) {
            throw new \RuntimeException('This set was loaded under v3; follow “Bring an environment to the content model v4” in docs/operations.md.');
        }

        if ($receipt && !$overwrite) {
            $this->activity->validate($set);

            return 'unchanged';
        }

        try {
            return $this->structure->withRouteScope(function () use (
                $set,
                $overwrite,
                $blocks,
                $independent,
                $receipt,
                $receiptId,
                $progress,
                &$written,
                &$context,
            ): string {
                return $this->lock->run(function () use (
                    $set,
                    $overwrite,
                    $blocks,
                    $independent,
                    $receipt,
                    $receiptId,
                    $progress,
                    &$written,
                    &$context,
                ): string {
                    $old = $this->ownership->read($set);
                    $records = $old;
                    $pageIds = $contentIds = [];
                    $now = $this->clock->now();

                    foreach ($set->contents as $row) {
                        $pageIds[$row['id']] = $this->ownership->id($set, 'p', $row['id'], $records);
                        $contentIds[$row['id']] = $this->ownership->id($set, 'c', $row['id'], $records);
                    }
                    $home = $set->home;

                    if (null === $home && !$set->clearsHome) {
                        $previousHome = array_search($this->site->settings()?->homePageId, $pageIds, true);
                        $home = \is_string($previousHome) ? $previousHome : null;
                    }
                    $plan = $this->plan($set, $pageIds, $contentIds, $records, $home, $now);
                    $context = 'set ' . $set->name;
                    $initialPlan = null === $home ? $plan : $this->plan($set, $pageIds, $contentIds, $records, null, $now);

                    if (null !== $home && $this->site->settings()?->homePageId === $pageIds[$home]) {
                        $initialPlan = $plan;
                    }
                    $included = [];

                    foreach ($plan as $record) {
                        if ($record['page'] instanceof Page) {
                            $included[$record['page']->id] = $record['paths'];
                        }
                    }

                    if ([] === $included) {
                        throw new \RuntimeException('Set ' . $set->name . ' has no page with a remaining language; nothing was changed.');
                    }

                    if (null !== $home && !isset($included[$pageIds[$home]])) {
                        throw new \RuntimeException('Set ' . $set->name . ' home page ' . $home . ' has no remaining language; nothing was changed.');
                    }
                    $rows = array_values(array_filter($set->contents, static fn (array $row): bool => isset($included[$pageIds[$row['id']]])));
                    $pageTargets = array_filter($pageIds, static fn (string $id): bool => isset($included[$id]));
                    $active = array_fill_keys([
                        ...array_map(static fn (array $row): string => $pageIds[$row['id']], $rows),
                        ...array_map(static fn (array $row): string => $contentIds[$row['id']], $rows),
                        ...array_map(static fn (array $record): string => $record['entry']->id, $plan),
                        ...array_map(static fn (array $record): string => $record['page']->id ?? '', $plan),
                    ], true);
                    $records = array_filter($records, static fn (string $id): bool => isset($active[$id]));
                    $this->preflight($set, $plan, $old);
                    $this->preflight($set, $initialPlan, $old);
                    $images = array_fill_keys([...array_keys($set->images), ...array_keys($set->gallery), ...array_keys($set->archives)], self::STAND_IN);
                    // The load below replaces what the set owns, so the check before it asks with the same word.
                    $removedPages = [];

                    if ($set->noActivity) {
                        // Keep language-skipped pages in the manifest. Pruning defers those pages.
                        $prefix = $this->ownership->kind($set, 'p');
                        $ownedPages = array_filter($old, static fn (string $key): bool => str_starts_with($key, $prefix), ARRAY_FILTER_USE_KEY);
                        $removedPages = array_values(array_diff($ownedPages, $pageIds));
                    }
                    $this->activity->validate($set, $pageTargets, true, $removedPages);
                    $seen = $missing = $storedLocales = [];

                    foreach ($rows as $row) {
                        $key = $row['id'];
                        $context = 'set content ' . $key;

                        if ($overwrite) {
                            $id = $pageIds[$key];
                            $stored = $this->db->fetchFirstColumn('SELECT locale FROM page_translation WHERE page_id = ?', [$id], [Types::STRING]);
                            $storedLocales[$id] = array_map(strval(...), $stored);
                            $disabled = $this->setLanguages->protectedValues($set->texts[$key]);

                            foreach (array_diff_key($disabled, array_flip($storedLocales[$id])) as $locale => $text) {
                                $missing[$id][$locale] = $this->translation($key, $locale, $text, $home === $key, new SiteLanguages());
                            }
                        }
                        $checked = $this->localizedBlocks($blocks($set, $key, $contentIds[$key], $images, $now, $pageTargets, true), $included[$pageIds[$key]]);
                        new Content($contentIds[$key], $this->name($set, $key), $checked);

                        if ('post' !== $row['kind'] && ([] !== $row['categories'] || [] !== $row['tags'])) {
                            throw new \RuntimeException($context . ' assigns taxonomy to a non-post page; nothing was changed.');
                        }

                        foreach (array_keys($included[$pageIds[$key]]) as $locale) {
                            if ('published' === $row['status'] && !$this->publicBlocks->hasContent($checked, $locale)) {
                                throw new \RuntimeException($context . ', language ' . $locale . ' has no complete content; nothing was changed.');
                            }
                        }

                        foreach ($checked as $block) {
                            if (isset($seen[$block->id])) {
                                throw new \RuntimeException('A block ID is used by two set contents; nothing was changed.');
                            }
                            $seen[$block->id] = true;
                        }
                    }
                    $context = 'set ' . $set->name;
                    $this->media->validate($set);
                    $ownedMedia = $this->media->created($set);
                    $this->media->assertKeysFree($set, $overwrite, $ownedMedia, [...array_values($pageIds), ...array_values($contentIds)]);

                    if ([] !== $old && !$overwrite) {
                        throw new \RuntimeException('An unfinished v4 import exists; use --overwrite.');
                    }
                    // An interrupted replacement must never retain a completed receipt for a partial website.
                    $written = true;
                    $progress->start('completion receipt removal');
                    $this->db->delete('fixture_load', ['id' => $receiptId], ['id' => Types::STRING]);
                    $progress->start('navigation seed');
                    $this->seed->seed();
                    $this->yieldSeed($set);

                    $progress->start('media');
                    $images = $this->media->ensure($set, $overwrite, $ownedMedia);
                    $progress->start('ownership records');
                    $this->ownership->stage($set, $records);
                    $contact = array_find($this->entries->entries(), static fn (NavigationEntry $entry): bool => 'page' === $entry->targetType && 'contact' === $entry->targetValue)?->id;

                    foreach ($rows as $row) {
                        $key = $row['id'];
                        $context = 'set content ' . $key;
                        $progress->start('content ' . $key);
                        $id = $pageIds[$key];
                        $paths = $included[$id] + array_fill_keys(array_keys($missing[$id] ?? []), '');
                        $incoming = $this->localizedBlocks(
                            $blocks($set, $key, $contentIds[$key], $images, $now, $pageTargets, false),
                            $paths,
                        );

                        if ($overwrite) {
                            $this->report->replaced($set, $key, $storedLocales[$id], array_keys($paths));
                            $incoming = $this->setLanguages->blocks($this->catalog, $this->blockStore->find($contentIds[$key]), $incoming);
                        }
                        $this->contents->saveForSet(new Content(
                            $contentIds[$key],
                            $this->name($set, $key),
                            $incoming,
                        ));
                    }
                    $context = 'set ' . $set->name;
                    $progress->start('taxonomy, newsletter lists, activity, operator and settings');
                    $independent(false, $images, $pageTargets);

                    $retiring = array_values(array_diff($old, $records));
                    $placements = new V4SetPages(
                        $this->db,
                        $this->pages,
                        $this->writer,
                        $this->structure,
                        $this->trees,
                        $this->entries,
                        $this->paths,
                        $this->setLanguages,
                        $this->transaction,
                        $this->securityLogger,
                        $this->languages,
                        $retiring,
                    );
                    $placements->place($initialPlan, $contact, $progress, $missing);
                    new V4SetPublication($placements, $this->writer)->write(
                        $set,
                        $rows,
                        $initialPlan,
                        $pageIds,
                        $images,
                        $home,
                        $now,
                        $progress,
                        $context,
                    );
                    $context = 'set ' . $set->name;

                    // Invented conversations belong to a demo. The set of a project is the content of a real site.
                    if (!$set->noActivity && !str_starts_with($set->receipt, 'project-')) {
                        $this->postActivity->load($set->name, $pageIds);
                    }
                    $progress->start('home setting');
                    $settings = $this->site->settings();

                    if (null !== $set->home || ($overwrite && $set->clearsHome)) {
                        $settings?->changeHome(null === $set->home ? null : $pageIds[$set->home]);

                        if ($settings instanceof \App\Core\Site\Domain\Settings) {
                            $this->site->saveSettings($settings);
                        }
                    }
                    $progress->start('obsolete records prune');
                    $prune = new V4SetPrune($this->db, $this->ownership, $this->writer, $this->structure, $this->paths);
                    $obsolete = array_diff($old, $records);
                    $skipped = array_values(array_diff($pageIds, array_keys($included)));
                    $deferred = $prune->deferred($set, $obsolete, $included, $skipped);
                    $this->messages += $prune->run($set, $obsolete, $deferred);
                    $independent(true, $images, $pageTargets);
                    $this->media->prune($set, $images);
                    $this->ownership->save($set, $records + $deferred);
                    $progress->start('completion receipt');
                    $this->db->insert('fixture_load', ['id' => $receiptId], ['id' => Types::STRING]);

                    return $receipt || [] !== $old ? 'replaced' : 'loaded';
                });
            });
        } catch (\Throwable $error) {
            $message = $error->getMessage();

            if ($error instanceof Rejected) {
                $details = array_map(static fn (array $violation): string => ($violation['field'] ?? '?') . ': ' . ($violation['message'] ?? $violation['code'] ?? '?'), $error->violations);

                if (isset($error->members['path'])) {
                    $details[] = 'address ' . $error->members['path'];
                }

                if (isset($error->members['pageTitle']) && '' !== $error->members['pageTitle']) {
                    $details[] = 'page ' . $error->members['pageTitle'];
                }
                $message = $context . ': ' . $message . ([] === $details ? '' : ' (' . implode('; ', $details) . ')');
            }

            if ($written) {
                throw $progress->failed($error, $message);
            }

            throw new \RuntimeException($message, $error->getCode(), previous: $error);
        }
    }

    /** @return array{string, array<string, string>} */
    public function blogListing(): array
    {
        $parent = $this->db->fetchOne(
            'SELECT p.node_id FROM page p JOIN tree_node n ON n.id = p.node_id WHERE p.id = ? AND p.type = ? AND p.trashed = ? AND n.tree_key = ?',
            [BaseContentSeed::BLOG, 'listing', false, 'nav:main'],
            [Types::STRING, Types::STRING, Types::BOOLEAN, Types::STRING],
        );
        $paths = $this->db->fetchAllKeyValue('SELECT locale,path FROM page_path WHERE page_id = ? AND current = ?', [BaseContentSeed::BLOG, true], [Types::STRING, Types::BOOLEAN]);

        if (!\is_string($parent) || [] === $paths) {
            throw new BlogUnavailable('Restore the seeded Blog listing in the header to load these posts');
        }

        return [$parent, $paths];
    }

    /** @return list<string> */
    public function notices(): array
    {
        return array_values($this->messages);
    }

    private function name(DemoSet $set, string $key): string
    {
        $texts = $set->texts[$key];

        return mb_substr(($texts[$this->defaultLocale] ?? array_first($texts) ?? throw new \LogicException('A set page has a translation.'))['title'], 0, 120);
    }

    /** @param array<string,string> $pageIds
     * @param array<string,string> $contentIds
     * @param array<string,string> $records
     *
     * @return list<array{root:string,entry:NavigationEntry,parent:?string,page:?Page,paths:array<string,string>}> */
    private function plan(DemoSet $set, array $pageIds, array $contentIds, array &$records, ?string $home, \DateTimeImmutable $now): array
    {
        $plan = $placed = [];
        $walk = function (array $nodes, string $root, ?string $parent, array $paths) use (&$walk, &$plan, &$placed, &$records, $set, $pageIds, $contentIds, $home, $now): void {
            foreach ($nodes as $node) {
                $key = (string) $node['id'];
                $entryId = $this->ownership->id($set, 'e', $root . ':' . $key, $records);
                $page = null;
                $ownPaths = $paths;
                $labels = array_filter($node['labels'] ?? [], fn (string $locale): bool => $this->language($locale, $paths), ARRAY_FILTER_USE_KEY);
                $address = null;

                if ([] === $labels && \in_array($node['type'], ['group', 'builtin'], true)) {
                    $this->messages['entry:' . $key] = 'Entry ' . $key . ' was omitted because no language remains.';
                    $walk($node['children'] ?? [], $root, $entryId, ['' => '']);

                    continue;
                }

                if ('listing' === $node['type']) {
                    $listingId = $this->ownership->id($set, 'p', 'listing:' . $key, $records);
                    $translations = [];
                    $members = $this->members($set, (string) ($node['section'] ?? $node['listing'] ?? 'news'));
                    $ownPaths = [];

                    foreach ($labels as $locale => $label) {
                        $slug = $node['slugs'][$locale] ?? new AsciiSlugger($locale)->slug($label)->lower()->toString();
                        $translations[] = new PageTranslation(
                            $locale,
                            $label,
                            $slug,
                            excerpt: DemoListingText::excerpt($node, $locale),
                            seoTitle: DemoListingText::seoTitle($node, $locale),
                            metaDescription: DemoListingText::metaDescription($node, $locale),
                            eyebrow: DemoListingText::eyebrow($node, $locale),
                        );
                        $ownPaths[$locale] = PagePath::compose($paths[$locale] ?? '', $slug, true);
                    }

                    if ([] === $translations) {
                        $this->messages['listing:' . $key] = 'Listing ' . $key . ' was omitted because no language remains.';
                        $walk(array_map(static fn (array $row): array => ['id' => $row['id'], 'type' => 'page', 'content' => $row['id']], $members), $root, $entryId, ['' => '']);

                        continue;
                    }
                    $allMembers = $members;
                    $members = array_values(array_filter($members, fn (array $row): bool => array_any($translations, static fn (PageTranslation $translation): bool => isset($set->texts[$row['id']][$translation->locale]))));
                    $page = new Page($listingId, $entryId, $translations, type: 'listing', listingType: $node['listing'] ?? 'news', members: array_map(static fn (array $row): string => $pageIds[$row['id']], $members));
                    $entry = new NavigationEntry($entryId, $labels, 'managed', $listingId, $node['visible'] ?? true);
                    $plan[] = ['root' => $root, 'entry' => $entry, 'parent' => $parent, 'page' => $page, 'paths' => $ownPaths];
                    $walk(array_map(static fn (array $row): array => ['id' => $row['id'], 'type' => 'page', 'content' => $row['id'], 'visible' => false], $allMembers), $root, $entryId, $ownPaths);

                    continue;
                }

                if ('page' === $node['type']) {
                    $contentKey = (string) $node['content'];

                    if (isset($placed[$contentKey])) {
                        if ($placed[$contentKey]) {
                            $entry = new NavigationEntry($entryId, $labels, 'managed', $pageIds[$contentKey], $node['visible'] ?? true, inheritTitle: true);
                            $plan[] = ['root' => $root, 'entry' => $entry, 'parent' => $parent, 'page' => null, 'paths' => []];
                            $walk($node['children'] ?? [], $root, $entryId, $paths);
                        }

                        continue;
                    }
                    $placed[$contentKey] = false;
                    $translations = [];
                    $ownPaths = [];

                    foreach ($set->texts[$contentKey] as $locale => $text) {
                        if (!$this->language((string) $locale, $paths)) {
                            continue;
                        }
                        $slug = $home === $contentKey ? '' : $text['slug'];

                        $translations[] = $this->translation($contentKey, (string) $locale, $text, '' === $slug);
                        $labels[$locale] ??= $text['title'];
                        $ownPaths[$locale] = PagePath::compose($paths[$locale] ?? '', $slug, true);
                    }

                    if ([] === $translations) {
                        $this->messages['page:' . $contentKey] = 'Page ' . $contentKey . ' was omitted because no language remains.';
                        $walk($node['children'] ?? [], $root, $entryId, ['' => '']);

                        continue;
                    }
                    $placed[$contentKey] = true;
                    $row = array_find($set->contents, static fn (array $row): bool => $row['id'] === $contentKey) ?? throw new \LogicException('Known set content.');
                    [$from, $until] = VisibilityPeriodInput::read(DemoVisibilityPeriod::resolve($row, $now));
                    $page = new Page(
                        $pageIds[$contentKey],
                        $entryId,
                        $translations,
                        [new PageContent($contentIds[$contentKey])],
                        type: $row['kind'],
                        visibleFrom: $from,
                        visibleUntil: $until,
                        publishedAt: 'published' === $row['status'] ? DemoPublication::date($row, $now) : null,
                    );
                    $entry = new NavigationEntry($entryId, $labels, 'managed', $page->id, $node['visible'] ?? true);
                } elseif ('group' === $node['type']) {
                    $slugs = [];

                    foreach ($labels as $locale => $label) {
                        $slug = new AsciiSlugger($locale)->slug($label)->lower()->toString();
                        $slugs[$locale] = ['slug' => $slug, 'automatic' => true];
                        $ownPaths[$locale] = PagePath::compose($paths[$locale] ?? '', $slug, false);
                    }
                    $address = ['enabled' => true, 'slugs' => $slugs, 'mode' => 'redirect_first_child', 'depth' => 'first_level'];
                    $entry = new NavigationEntry($entryId, $labels, 'group', '', $node['visible'] ?? true, address: $address);
                } else {
                    $entry = new NavigationEntry($entryId, $labels, 'page', $node['value'], $node['visible'] ?? true);
                }
                $plan[] = ['root' => $root, 'entry' => $entry, 'parent' => $parent, 'page' => $page, 'paths' => $page instanceof Page || null !== $address ? $ownPaths : []];
                $walk($node['children'] ?? [], $root, $entryId, $ownPaths);
            }
        };
        $walk($set->header, 'nav:main', null, []);
        $walk($set->footer, 'nav:footer', null, []);

        // Direct children belong to the listing without editing its curated members or taking ownership of it.
        $posts = $set->existingBlogPosts($now);

        if ([] !== $posts) {
            [$parent, $paths] = $this->blogListing();
            $walk(array_map(static fn (array $row): array => ['id' => 'unplaced:' . $row['id'], 'type' => 'page', 'content' => $row['id'], 'visible' => false], $posts), 'nav:main', $parent, $paths);
        }

        foreach ($set->contents as $content) {
            if (!isset($placed[$content['id']])) {
                // A v4 page needs a node. Unplaced set contents stay out of the visitor's menu.
                $walk([['id' => 'unplaced:' . $content['id'], 'type' => 'page', 'content' => $content['id'], 'visible' => false]], 'nav:main', null, []);
            }
        }

        $walk = null;

        return $plan;
    }

    /** @param list<array{root:string,entry:NavigationEntry,parent:?string,page:?Page,paths:array<string,string>}> $plan
     * @param array<string,string> $owned */
    private function preflight(DemoSet $set, array $plan, array $owned): void
    {
        $claims = [];
        $pages = $contents = [];

        foreach ($owned as $key => $id) {
            if (str_starts_with($key, $this->ownership->kind($set, 'p'))) {
                $pages[] = $id;
            } elseif (str_starts_with($key, $this->ownership->kind($set, 'c'))) {
                $contents[] = $id;
            }
        }

        $foreignUse = [] !== $contents && false !== $this->db->fetchOne(
            'SELECT content_id FROM page_content WHERE content_id IN (?) AND page_id NOT IN (?)'
                . ' UNION ALL SELECT content_id FROM page_public_content WHERE content_id IN (?) AND page_id NOT IN (?)',
            [$contents, $pages, $contents, $pages],
            [ArrayParameterType::STRING, ArrayParameterType::STRING, ArrayParameterType::STRING, ArrayParameterType::STRING],
        );

        if ($foreignUse) {
            throw new \RuntimeException('A set content is used by a foreign page; nothing was changed.');
        }

        foreach ($this->db->fetchAllAssociative('SELECT r.page_id,r.entry_id,r.locale,r.path,t.title,p.members,p.node_id,n.lft,n.rgt FROM page_path r LEFT JOIN page p ON p.id = r.page_id LEFT JOIN page_translation t ON t.page_id = p.id AND t.locale = r.locale LEFT JOIN tree_node n ON n.id = p.node_id WHERE r.current = TRUE') as $row) {
            $id = (string) ($row['page_id'] ?? $row['entry_id']);

            $yieldingHome = BaseContentSeed::HOME === $id && (null !== $set->home || \in_array('home', $set->hide, true));

            if ($yieldingHome && $this->occupiedSeed($row)) {
                $query = V4PageRows::NOTICE_ROWS
                    . 'WHERE n.tree_key = (SELECT tree_key FROM tree_node WHERE id = ?) AND n.lft > ? AND n.rgt < ? ORDER BY n.lft,t.locale';
                $children = $this->db->fetchAllAssociative($query, [(string) $row['node_id'], (int) $row['lft'], (int) $row['rgt']], [Types::STRING, Types::INTEGER, Types::INTEGER]);
                $names = array_map(fn (array $labels): string => $labels[$this->defaultLocale] ?? array_first($labels) ?? 'Unnamed entry', V4PageRows::noticeLabels($children));

                throw new \RuntimeException('Move the pages and groups below the seeded Home first: ' . implode(', ', array_unique($names)) . '; nothing was changed.');
            }
            $yieldingBlog = BaseContentSeed::BLOG === $id && \in_array('blog', $set->hide, true)
                && !$this->occupiedSeed($row);

            if (\in_array($id, $owned, true) || $yieldingHome || $yieldingBlog) {
                continue;
            }
            $claims[$row['locale'] . ':' . $row['path']] = (string) ($row['title'] ?? '');
            $node = $row['node_id'] ?? $row['entry_id'];

            if (\is_string($node)) {
                $projected = $this->foreignPath($node, (string) $row['locale'], (string) $row['path'], $plan);
                $claims[$row['locale'] . ':' . $projected] = (string) ($row['title'] ?? '');
            }
        }
        $seen = [];
        $trees = [];

        if ([] !== $set->existingBlogPosts($this->clock->now())) {
            $blog = $this->db->fetchOne('SELECT node_id FROM page WHERE id = ?', [BaseContentSeed::BLOG], [Types::STRING]);
            $trees['nav:main'] = new TreeStructure($this->trees->breadcrumb('nav:main', (string) $blog));
        }

        foreach ($plan as $record) {
            if ($record['page'] instanceof Page) {
                $type = $this->db->fetchOne('SELECT type FROM page WHERE id = ?', [$record['page']->id], [Types::STRING]);

                if (\is_string($type) && $type !== $record['page']->type) {
                    throw new \RuntimeException('A set page cannot change its immutable type; nothing was changed.');
                }
            }

            if (isset($seen[$record['entry']->id])) {
                throw new \RuntimeException('Duplicate structure entry; nothing was changed.');
            }
            $seen[$record['entry']->id] = true;
            $trees[$record['root']] ??= new TreeStructure([]);

            try {
                $trees[$record['root']]->insert($record['entry']->id, $record['parent'], null);
            } catch (\DomainException $error) {
                throw new \RuntimeException('Set structure has an invalid tree target; nothing was changed.', $error->getCode(), previous: $error);
            }

            foreach ($record['paths'] as $locale => $path) {
                new PagePath($locale, $path, pageId: $record['page']?->id, entryId: $record['page'] instanceof Page ? null : $record['entry']->id);
                $key = $locale . ':' . $path;

                if (isset($claims[$key]) || $this->reserved->contains($path, $locale)) {
                    throw new \RuntimeException('Set address /' . $locale . ('' === $path ? '' : '/' . $path) . ' is reserved or already in use' . ('' !== ($claims[$key] ?? '') ? ' by page ' . $claims[$key] : '') . '; nothing was changed.');
                }
                $claims[$key] = $record['entry']->labels[$locale] ?? '';
            }
        }
    }

    /** A retained operator descendant inherits its nearest planned ancestor's new address before any write.
     * @param list<array{root:string,entry:NavigationEntry,parent:?string,page:?Page,paths:array<string,string>}> $plan */
    private function foreignPath(string $node, string $locale, string $path, array $plan): string
    {
        $query = 'SELECT n.id,r.path FROM tree_node n JOIN tree_node leaf ON leaf.tree_key = n.tree_key AND leaf.id = ? '
            . 'LEFT JOIN page p ON p.node_id = n.id LEFT JOIN page_path r ON (r.page_id = p.id OR r.entry_id = n.id) '
            . 'AND r.locale = ? AND r.current = TRUE WHERE n.lft < leaf.lft AND n.rgt > leaf.rgt ORDER BY n.depth DESC';

        foreach ($this->db->fetchAllAssociative($query, [$node, $locale], [Types::STRING, Types::STRING]) as $ancestor) {
            $record = array_find($plan, static fn (array $record): bool => $record['entry']->id === $ancestor['id']);
            $prefix = $record['paths'][$locale] ?? null;
            $previous = $ancestor['path'];

            if (!\is_string($prefix) || !\is_string($previous)) {
                continue;
            }

            if ('' === $previous) {
                return ltrim($prefix . '/' . $path, '/');
            }

            if (str_starts_with($path, $previous . '/')) {
                return ltrim($prefix . substr($path, \strlen($previous)), '/');
            }
        }

        return $path;
    }

    private function yieldSeed(DemoSet $set): void
    {
        foreach ([BaseContentSeed::HOME => 'home', BaseContentSeed::BLOG => 'blog'] as $id => $kind) {
            if (!\in_array($kind, $set->hide, true) && ('home' !== $kind || null === $set->home)) {
                continue;
            }
            $row = $this->db->fetchAssociative('SELECT p.*,n.tree_key,n.lft,n.rgt FROM page p JOIN tree_node n ON n.id = p.node_id WHERE p.id = ?', [$id], [Types::STRING]);

            if (false === $row) {
                continue;
            }
            $this->structure->run((string) $row['tree_key'], function () use ($row, $id, $kind): void {
                $entry = array_find($this->entries->entries(), static fn (NavigationEntry $entry): bool => $entry->id === $row['node_id']);

                if ($entry instanceof NavigationEntry) {
                    $this->entries->save(new NavigationEntry($entry->id, $entry->labels, $entry->targetType, $entry->targetValue, false, $entry->newTab, $entry->address, $entry->access, $entry->accessGroups));
                }

                if (EditorReads::flag($row['trashed']) || $this->occupiedSeed($row)) {
                    return;
                }

                foreach ($this->db->fetchAllAssociative('SELECT locale,state FROM page_language_state WHERE page_id = ?', [$id], [Types::STRING]) as $state) {
                    if (\in_array($state['state'], ['published', 'scheduled'], true)) {
                        $this->writer->language($id, (string) $state['locale'], 'draft');
                    }
                }
                $page = $this->pageRows->read($row);
                // The page store retains disabled rows and accepts only editable translations.
                $translations = array_map(
                    static fn (PageTranslation $text): PageTranslation => new PageTranslation(
                        $text->locale,
                        $text->title,
                        'seeded-' . $kind,
                        false,
                        $text->excerpt,
                        $text->seoTitle,
                        $text->metaDescription,
                        $text->noindex,
                        $text->nofollow,
                        $text->eyebrow,
                        $text->teaserCaption,
                    ),
                    array_values(array_filter($page->translations, fn (PageTranslation $text): bool => $this->languages->allows($text->locale))),
                );

                if ([] === $translations) {
                    return;
                }
                $this->pages->save(new Page($page->id, $page->entryId, $translations, $page->contents, $page->version + 1, type: $page->type, visibleFrom: $page->visibleFrom, visibleUntil: $page->visibleUntil, teaserMediaId: $page->teaserMediaId, publishedAt: $page->publishedAt, access: $page->access, accessGroups: $page->accessGroups, listingType: $page->listingType, members: $page->members, includeSubListings: $page->includeSubListings), $page->version);
            });
        }
    }

    /** @return list<SetContent> */
    private function members(DemoSet $set, string $section): array
    {
        return $set->posts($section, $this->clock->now());
    }

    /** @param array{title:string,slug:string,excerpt:string,seoTitle:?string,body:string,imageAlt:string,eyebrow?:string,teaserCaption?:string} $text */
    private function translation(string $key, string $locale, array $text, bool $home, ?SiteLanguages $languages = null): PageTranslation
    {
        try {
            $translations = EditorInput::translations([
                [
                    'locale'        => $locale,
                    'title'         => $text['title'],
                    'slug'          => $text['slug'],
                    'slugAutomatic' => false,
                    'excerpt'       => $text['excerpt'],
                    'eyebrow'       => $text['eyebrow'] ?? '',
                    'teaserCaption' => $text['teaserCaption'] ?? '',
                    'seoTitle'      => $text['seoTitle'] ?? '',
                ],
            ], $languages ?? $this->languages, $home);

            return array_first($translations);
        } catch (Rejected $error) {
            $details = array_map(static fn (array $violation): string => ($violation['field'] ?? '?') . ': ' . ($violation['message'] ?? $violation['code'] ?? '?'), $error->violations);

            throw new \RuntimeException('Set content ' . $key . ', language ' . $locale . ': ' . implode('; ', $details) . '; nothing was changed.', $error->getCode(), previous: $error);
        }
    }

    /** @param list<Block> $blocks
     * @param array<string,string> $paths
     *
     * @return list<Block> */
    private function localizedBlocks(array $blocks, array $paths): array
    {
        return array_map(static fn (Block $block): Block => new Block($block->id, $block->type, $block->version, $block->shared, array_intersect_key($block->texts, $paths), array_values(array_filter($block->omittedIn, static fn (string $locale): bool => isset($paths[$locale]))), $block->visibleFrom, $block->visibleUntil), $blocks);
    }

    /** @param array<string,mixed> $row */
    private function occupiedSeed(array $row): bool
    {
        return (int) $row['rgt'] > (int) $row['lft'] + 1
            || [] !== json_decode((string) $row['members'], true, 8, \JSON_THROW_ON_ERROR);
    }

    /** @param array<string,string> $parentPaths */
    private function language(string $locale, array $parentPaths): bool
    {
        if (!$this->languages->allows($locale) || ([] !== $parentPaths && !isset($parentPaths[$locale]))) {
            if (!$this->languages->allows($locale) || !isset($parentPaths[''])) {
                $this->messages['language:' . $locale] = 'Language ' . $locale . ' was skipped where disabled or absent on the parent.';
            }

            return false;
        }

        return true;
    }

}
