<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Content\Application\HomeTarget;
use App\Core\Content\Application\PageStructure;
use App\Core\Shared\Application\DocumentAddresses;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\ContentContacts;
use App\Core\Shared\Domain\MediaLink;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Shared\Domain\TreeStructure;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Domain\Settings;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

/** Explicit public projection; an empty configured menu never revives default links. A Group that uses its name in the
 * address carries its own localized paths (the menu then links to it); any other Group has none.
 *
 * @phpstan-type PublicNavigationState array{entries:array<string,array{labels:array<string,string>,targetType:string,targetValue:string,visible:bool,newTab:bool,external:bool}>,children:array<string,list<string>>}
 * @phpstan-type NavigationState array{entries: array<string, NavigationEntry>, positions: array<string, TreePosition>, children: array<string, list<string>>} */
final readonly class ReadNavigation
{
    public function __construct(private NavigationStore $store, private Trees $trees, private NavigationCategoryTargets $categories, private SiteRepository $site, private NavigationRoots $roots, private PageRoutes $pages, private ?PageStore $pageStore = null, private ?PageContent $content = null, private ?AuthorizationCheckerInterface $authorization = null, private ?PageStructure $v4 = null, private ?\App\Core\Shared\Application\ModuleGate $modules = null, private ?DocumentAddresses $media = null)
    {
    }

    /** @param array{revision:?int,rows:list<array<string,mixed>>,paths:array<string,array<string,string>>,titles?:array<string,array<string,string>>,homeLocales?:array<string,bool>}|null $snapshot
     * @param list<array{id:string,labels:array<string,string>,paths:array<string,string>}>|null $categories
     *
     * @return array{initialized: bool, items: list<array<string, mixed>>} */
    public function publicView(string $root = NavigationEntry::TREE, ?array $snapshot = null, ?array $categories = null): array
    {
        if (true === $this->v4?->enabled()) {
            $read = $snapshot ?? $this->v4->navigation($root);
            $entries = $positions = $children = [];

            $homeLocales = $read['homeLocales'] ?? [];

            foreach ($read['rows'] as $row) {
                $id = (string) $row['id'];
                $labels = array_intersect_key(json_decode((string) $row['labels'], true, 4, JSON_THROW_ON_ERROR), array_fill_keys(Settings::LOCALES, true));
                $targetType = (string) $row['target_type'];
                $targetValue = (string) $row['target_value'];

                if ('managed' === $targetType) {
                    $labels = array_intersect_key($labels + ($read['titles'][$targetValue] ?? []), $read['paths'][$targetValue] ?? []);
                }

                if (HomeTarget::builtin($targetType, $targetValue)) {
                    $labels = array_diff_key($labels, $homeLocales);

                    if ([] === $labels) {
                        continue;
                    }
                }

                // Reuse the existing URL policy for actual links/static paths; managed targets use the positive published-path map.
                if (in_array($targetType, ['link', 'page'], true)) {
                    try {
                        new NavigationEntry($id, $labels, $targetType, $targetValue);
                    } catch (\InvalidArgumentException) {
                        continue;
                    }
                }

                $entries[$id] = ['labels' => $labels, 'targetType' => $targetType, 'targetValue' => $targetValue, 'visible' => in_array($row['visible'], [true, 1, '1', 't', 'true'], true), 'newTab' => in_array($row['new_tab'], [true, 1, '1', 't', 'true'], true), 'external' => 'link' === $targetType && str_starts_with(strtolower($targetValue), 'https://')];
                $children[$row['parent_id'] ?? 'root'][] = $id;
            }

            return ['initialized' => null !== $read['revision'], 'items' => $this->project(['entries' => $entries, 'positions' => $positions, 'children' => $children], $categories ?? $this->publicCategories($read['rows']), $read['paths'], array_any($entries, static fn (array $entry): bool => 'page' === $entry['targetType'] && 'terms' === $entry['targetValue']) ? ($this->site->settings()->legalTerms ?? false) : true, true)];
        }
        $read = $this->snapshot($root);

        return ['initialized' => null !== $read['revision'], 'items' => $this->project($read['state'], $this->categories->entries(), $this->pages->localizedPaths(true))];
    }

    /** @param list<array<string,mixed>> $rows
     * @return list<array{id:string,labels:array<string,string>,paths:array<string,string>}> */
    public function publicCategories(array $rows): array
    {
        $ids = [];

        foreach ($rows as $row) {
            if ('category' === $row['target_type']) {
                $ids[] = (string) $row['target_value'];
            }
        }

        return [] === $ids ? [] : $this->categories->entries(array_values(array_unique($ids)));
    }

    /** @return list<array<string,mixed>>|null */
    public function structurePages(string $root): ?array
    {
        return true === $this->v4?->enabled() ? $this->v4->pages($root, forStructure: true) : null;
    }

    /** @param array<string,array<string,string>> $titles
     * @return array{revision: int, items: list<array<string, mixed>>, categories: list<array{id: string, labels: array<string, string>, paths: array<string, string>}>, preview: list<array<string, mixed>>} */
    public function admin(string $root = NavigationEntry::TREE, array $titles = []): array
    {
        $this->roots->require($root);
        $read = $this->snapshot($root);
        $state = $read['state'];
        $hideCategories = true === $this->v4?->enabled() && (true !== $this->authorization?->isGranted('blog.read') || false === $this->modules?->isActive(ModuleRegistry::BLOG));
        $categories = $hideCategories ? [] : $this->categories->entries();
        $items = [];
        $structure = true === $this->v4?->enabled() ? $this->v4 : null;
        $localized = $structure?->paths(false) ?? $this->pages->localizedPaths();
        $missing = $this->pages->missingLocales();
        $hidePages = $structure instanceof PageStructure && true !== $this->authorization?->isGranted('page.read');
        $targets = $hidePages ? [] : ($structure?->menuTargets($root) ?? []);

        foreach ($state['positions'] as $id => $position) {
            $entry = $state['entries'][$id];
            $hidden = ($hidePages && 'managed' === $entry->targetType) || ($hideCategories && 'category' === $entry->targetType);

            $target = 'managed' === $entry->targetType ? ($targets[$entry->targetValue] ?? null) : null;

            if ($hidden || ($target['trashed'] ?? false)) {
                unset($localized[$entry->targetValue]);
            }
            $page = 'managed' === $entry->targetType ? $this->pageStore?->get($entry->targetValue) : null;
            $contentId = $page?->contentId;
            $trashed = true === $this->authorization?->isGranted('blog.read') && null !== $contentId ? (bool) ($this->content?->row($contentId)['trashed'] ?? false) : null;
            $items[] = ['id' => $id, 'address' => null === $entry->address ? null : [...$entry->address, 'paths' => $localized[$id] ?? [], 'missingLocales' => $missing[$id] ?? []], 'parentId' => $position->parentId, 'sortOrder' => $position->sortOrder, 'depth' => $position->depth,
                ...(($target['listingOwner'] ?? null) === $id ? ['listingOwner' => true, 'listingTrashed' => $target['trashed']] : []),
                'contentTrashed' => $trashed,
                'labels'         => $hidden ? [] : $entry->labels, 'target' => ['type' => $entry->targetType, 'value' => $hidden ? '' : $entry->targetValue], 'visible' => $entry->visible, 'newTab' => $entry->newTab];
        }

        return ['revision' => $read['revision'] ?? 0, 'items' => $items, 'categories' => $categories, 'preview' => $this->project($state, $categories, $localized, titles: $titles)];
    }

    /** Pair content and structure with their actual revision, including a concurrent commit during a read.
     * @return array{revision: ?int, state: NavigationState} */
    private function snapshot(string $root = NavigationEntry::TREE): array
    {
        for ($attempt = 0; $attempt < 3; ++$attempt) {
            $revision = $this->store->revision($root);

            try {
                $state = $this->state($root);
            } catch (Rejected $error) {
                if (Rejection::StoreUnavailable !== $error->reason || $revision === $this->store->revision($root)) {
                    throw $error;
                }

                continue;
            }

            if ($revision === $this->store->revision($root)) {
                return ['revision' => $revision, 'state' => $state];
            }
        }

        throw new Rejected(Rejection::StoreUnavailable);
    }

    /** @return NavigationState */
    private function state(string $root): array
    {
        $entries = $positions = $children = [];

        foreach ($this->store->entries($root) as $entry) {
            $entries[$entry->id] = $entry;
        }
        $nodes = $this->trees->nodes($root);

        if ([] !== new TreeStructure($nodes)->violations() || \count($nodes) !== \count($entries)) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        foreach ($nodes as $node) {
            if (!isset($entries[$node->id])) {
                throw new Rejected(Rejection::StoreUnavailable);
            }
            $positions[$node->id] = $node;
            $children[$node->parentId ?? 'root'][] = $node->id;
        }

        return ['entries' => $entries, 'positions' => $positions, 'children' => $children];
    }

    /** @param array<string,array<string,string>> $titles
     * @param NavigationState|PublicNavigationState                                                $state
     * @param list<array{id: string, labels: array<string, string>, paths: array<string, string>}> $categories
     * @param array<string, array<string, string>>                                                 $managed
     *
     * @return list<array<string, mixed>> */
    private function project(array $state, array $categories, array $managed, ?bool $termsEnabled = null, bool $memoizeLabels = false, array $titles = []): array
    {
        $entries = [];

        foreach ($state['entries'] as $id => $entry) {
            $entries[$id] = $entry instanceof NavigationEntry ? ['labels' => $entry->labels + ('managed' === $entry->targetType ? ($titles[$entry->targetValue] ?? []) : []), 'targetType' => $entry->targetType, 'targetValue' => $entry->targetValue, 'visible' => $entry->visible, 'newTab' => $entry->newTab, 'external' => $entry->external()] : $entry;
        }
        $documents = [];

        foreach ($entries as $id => $entry) {
            if ('link' === $entry['targetType'] && null !== ($document = MediaLink::fieldId($entry['targetValue']))) {
                $documents[$id] = $document;
            }
        }
        $public = [] === $documents ? [] : $this->media?->publicDocuments(array_values($documents)) ?? [];

        foreach ($entries as $id => $entry) {
            if (!isset($documents[$id])) {
                continue;
            }
            $document = $documents[$id];

            if (!isset($public[$document])) {
                $entries[$id]['visible'] = false;

                continue;
            }
            // Native navigation keeps the media path outside the localized Angular router.
            $entries[$id]['targetValue'] = $public[$document];
            $entries[$id]['external'] = true;
        }
        $paths = array_column($categories, 'paths', 'id');

        if (true === $this->v4?->enabled()) {
            $names = array_column($categories, 'labels', 'id');

            foreach ($entries as $id => $entry) {
                if ('category' === $entry['targetType']) {
                    $target = $entry['targetValue'];
                    $entries[$id]['labels'] = array_intersect_key($entry['labels'] + ($names[$target] ?? []), $paths[$target] ?? []);
                }
            }
        }
        $terms = $termsEnabled ?? ($this->site->settings()->legalTerms ?? false);
        $cleaned = [];
        $cleanLabel = static function (string $value) use (&$cleaned, $memoizeLabels): string {
            if (!$memoizeLabels) {
                return ContentContacts::omit($value);
            }

            return $cleaned['label:' . $value] ??= ContentContacts::omit($value);
        };
        $walk = function (string $parent) use (&$walk, $state, $entries, $paths, $terms, $managed, $cleanLabel): array {
            $items = [];

            foreach ($state['children'][$parent] ?? [] as $id) {
                $entry = $entries[$id];
                $module = 'category' === $entry['targetType'] && true !== $this->v4?->enabled() ? 'blog' : ('page' === $entry['targetType'] && \in_array($entry['targetValue'], ['contact', 'blog'], true) ? $entry['targetValue'] : null);

                if (null !== $module && false === $this->modules?->isActive($module)) {
                    continue;
                }

                if (!$entry['visible'] || ('managed' === $entry['targetType'] && !isset($managed[$entry['targetValue']])) || ('page' === $entry['targetType'] && 'terms' === $entry['targetValue'] && !$terms) || ('category' === $entry['targetType'] && [] === ($paths[$entry['targetValue']] ?? []))) {
                    continue;
                }
                $items[] = ['labels' => array_map($cleanLabel, $entry['labels']), 'path' => \in_array($entry['targetType'], ['category', 'managed', 'group'], true) || ('page' === $entry['targetType'] && 'home' === $entry['targetValue']) ? '' : $entry['targetValue'],
                    'paths'          => 'category' === $entry['targetType'] ? $paths[$entry['targetValue']] : ('managed' === $entry['targetType'] ? $managed[$entry['targetValue']] : ('group' === $entry['targetType'] ? ($managed[$id] ?? null) : null)),
                    ...('group' === $entry['targetType'] ? ['group' => true] : []),
                    'external' => $entry['external'], 'newTab' => $entry['newTab'], 'children' => $walk($id)];
            }

            return $items;
        };

        $items = $walk('root');
        // Release the recursive closure's captured forest and paths before the next root is read.
        $walk = null;

        return $items;
    }
}
