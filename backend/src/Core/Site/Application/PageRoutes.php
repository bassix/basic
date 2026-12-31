<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\AddressHistory;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;

/** Single route projection for menus, public resolution, previews and discovery. */
final readonly class PageRoutes
{
    public const array RESERVED = [
        'my-account',
        'mein-konto',
        'mon-compte',
        'mi-cuenta',
        'mio-account',
        'mijn-account',
        'moje-konto',
        'admin',
        'api',
        'media',
        'assets',
        'styleguide',
        'newsletter',
        'contact',
        'kontakt',
        'contacto',
        'contatto',
        'contatti',
        'regulamin',
        'conditions-generales',
        'terminos-y-condiciones',
        'condiciones',
        'algemene-voorwaarden',
        'termini-e-condizioni',
        'login',
        'account',
        'konto',
        'compte',
        'cuenta',
        'legal-notice',
        'impressum',
        'privacy',
        'datenschutz',
        'terms',
        'agb',
        'aviso-legal',
        'privacidad',
        'mentions-legales',
        'confidentialite',
        'note-legali',
        'informativa-privacy',
        'juridische-informatie',
        'privacyverklaring',
        'nota-prawna',
        'polityka-prywatnosci',
    ];
    public function __construct(
        private PageStore $pages,
        private NavigationRoots $roots,
        private NavigationStore $entries,
        private Trees $trees,
        private PageContent $content,
        private ReservedPaths $reserved = new ReservedPaths(),
        private ?AddressHistory $history = null,
        private ?PageRoutePreference $preference = null,
        private ?\App\Core\Shared\Application\ModuleGate $modules = null,
        private LocalizedValues $localized = new LocalizedValues(),
        private ?\App\Core\Content\Application\PageStructure $v4 = null,
    ) {
    }

    /** @return array<string, string> Public v3 paths, including pages that opt out of indexing. */
    public function designatedHomePaths(?string $pageId): array
    {
        return null === $pageId ? [] : ($this->paths(true)[$pageId] ?? []);
    }

    /** Page paths are keyed by Page id, Group paths by their entry id; Groups only own a path while "use name in the address" is on.
     * @return array<string, array<string, string>> */
    public function paths(bool $public = false, bool $validateReserved = false, ?string $onlyContent = null): array
    {
        $owners = $this->owners();
        $paths = $seen = $available = $groups = [];
        $trees = [];

        foreach ($this->roots->roots() as $root) {
            $byId = [];

            foreach ($this->entries->entries($root->id) as $entry) {
                $byId[$entry->id] = $entry;
            }
            $trees[] = ['id' => $root->id, 'nodes' => array_map(static fn (\App\Core\Shared\Domain\TreePosition $node): array => ['id' => $node->id, 'parent' => $node->parentId], $this->trees->nodes($root->id)), 'entries' => $byId];
        }
        $waiting = [];

        if ($public && true !== $this->v4?->enabled() && false !== $this->modules?->isActive(ModuleRegistry::BLOG)) {
            foreach ($trees as $tree) {
                foreach ($tree['nodes'] as $node) {
                    $parent = $owners[$node['parent'] ?? ''] ?? null;
                    $child = $owners[$node['id']] ?? null;

                    if (null !== $child && (null === $onlyContent || $child->contentId === $onlyContent) && 'listing' === $parent?->kind && !$parent->published
                        && false === ($tree['entries'][$node['id']]->visible ?? null)
                        && in_array($child->id, $parent->members, true)
                        && null !== $child->contentId && 'post' === ($this->content->row($child->contentId)['kind'] ?? null)) {
                        $waiting[$child->id] = true;
                    }
                }
            }
        }
        $projection = self::project($trees, $owners, $this->reserved, $this->preference, retainReplaced: $public);

        // New reservations never hide stored Pages or prevent the editor from opening them for repair.
        $blocking = array_values(array_filter($projection['conflicts'], static fn (array $conflict): bool => $validateReserved || 'reserved' !== $conflict['reason']));

        if ([] !== $blocking) {
            if (!$this->localized->editable($blocking[0]['locale'])) {
                throw new Rejected(Rejection::RouteCollision, members: ['locale' => $blocking[0]['locale'], 'pageId' => $blocking[0]['id']]);
            }

            // The first conflicting entry is named (its path and id), so the editor knows what to rename.
            throw new Rejected(Rejection::Validation, violations: [['field' => 'slugs', 'code' => 'route_collision', 'path' => $blocking[0]['path'], 'id' => $blocking[0]['id']]]);
        }

        foreach ($projection['routes'] as $route) {
            $page = $route['page'];
            $group = $route['group'];
            $locale = $route['locale'];
            $path = $route['path'];
            $id = $route['id'];

            if ($public && $page instanceof ManagedPage) {
                if (null !== $onlyContent && $page->contentId !== $onlyContent) {
                    continue;
                }

                if ('listing' === $page->kind && (!$page->published || false === $this->modules?->isActive(ModuleRegistry::BLOG))) {
                    continue;
                }

                if (isset($waiting[$id])) {
                    continue;
                }

                if ('page' === $page->kind) {
                    $content = $page->contentId ?? '';
                    $available[$content] ??= $this->content->available($content);

                    if (!\in_array($locale, $available[$content], true)) {
                        continue;
                    }
                }
            }

            if ($group instanceof NavigationEntry && $public) {
                $groups[] = [$route['root'], $route['node'], $locale, $path];

                continue;
            }
            $paths[$id][$locale] = $path;
        }

        if ($public) {
            $this->publishGroups($paths, $groups, $owners);
            // Choose between staged claims only after language publication and Group availability are known.
            $published = new PageRouteCollector($this->reserved, $this->preference);

            foreach ($projection['routes'] as $route) {
                if (isset($paths[$route['id']][$route['locale']])) {
                    $published->add($route);
                }
            }
            $paths = [];

            foreach ($published->result()['routes'] as $route) {
                $paths[$route['id']][$route['locale']] = $route['path'];
            }
        }

        return $paths;
    }

    /**
     * The one route walker (#1276): every path of the given trees, computed from the Pages and Groups at their nodes. The stored
     * structure (`paths()`) and a content set that is checked before it is written both go through here, so they cannot drift.
     * A route that is reserved, too long or taken inside the structure is reported as a conflict instead of thrown.
     *
     * @param list<array{id: string, nodes: list<array{id: string, parent: ?string}>, entries: array<string, NavigationEntry>}> $trees
     * @param array<string, ManagedPage>                                                                                        $owners Page by the entry id that owns it
     *
     * @return array{routes: list<array{root: string, node: string, id: string, locale: string, path: string, page: ?ManagedPage, group: ?NavigationEntry}>, conflicts: list<array{locale: string, path: string, id: string, other: ?string, reason: string}>}
     */
    public static function project(
        array $trees,
        array $owners,
        ReservedPaths $reserved = new ReservedPaths(),
        ?PageRoutePreference $preference = null,
        bool $retainReplaced = false,
    ): array {
        $projection = new PageRouteCollector($reserved, $preference, $retainReplaced);

        foreach ($trees as $tree) {
            $byId = $tree['entries'];
            $parents = [];

            foreach ($tree['nodes'] as $node) {
                $parents[$node['id']] = $node['parent'];
            }

            foreach ($tree['nodes'] as $node) {
                $page = $owners[$node['id']] ?? null;
                $entry = $byId[$node['id']] ?? null;
                $group = $entry instanceof NavigationEntry && self::addressed($entry) ? $entry : null;

                if (!$page instanceof ManagedPage && !$group instanceof NavigationEntry) {
                    continue;
                }

                if ($page instanceof ManagedPage && (($entry->targetValue ?? null) !== $page->id || 'managed' !== ($entry->targetType ?? null))) {
                    throw new Rejected(Rejection::StoreUnavailable);
                }
                $id = $page instanceof ManagedPage ? $page->id : $node['id'];
                $own = $page instanceof ManagedPage ? array_map(static fn (array $slug): string => $slug['slug'], $page->slugs) : array_map(static fn (array $slug): string => $slug['slug'], $group->address['slugs'] ?? []);
                $ancestors = [];

                for ($up = $parents[$node['id']] ?? null; null !== $up; $up = $parents[$up] ?? null) {
                    array_unshift($ancestors, $up);
                }

                foreach ($own as $locale => $segment) {
                    $parts = [];

                    foreach ($ancestors as $ancestor) {
                        $part = self::segmentOf($owners[$ancestor] ?? null, $byId[$ancestor] ?? null, $locale);

                        if (false === $part) {
                            continue 2; // A missing ancestor locale never falls back to another language.
                        }

                        if (null !== $part) {
                            $parts[] = $part;
                        }
                    }
                    $parts[] = $segment;
                    $path = implode('/', $parts);
                    $projection->add([
                        'root'   => $tree['id'],
                        'node'   => $node['id'],
                        'id'     => $id,
                        'locale' => $locale,
                        'path'   => $path,
                        'page'   => $page,
                        'group'  => $group,
                    ]);
                }
            }
        }

        return $projection->result();
    }

    /** @return array<string, array<string, string>> */
    public function localizedPaths(bool $public = false): array
    {
        $result = [];

        foreach ($this->paths($public) as $id => $locales) {
            foreach ($locales as $locale => $path) {
                $result[$id][$locale] = '/' . $locale . '/' . $path;
            }
        }

        return $result;
    }

    /** @param array<string, array{slug: string, automatic: bool}> $slugs
     * @return array<string, string> */
    public function proposal(string $root, ?string $parentId, array $slugs): array
    {
        $owners = $this->owners();
        $byId = [];

        foreach ($this->entries->entries($root) as $entry) {
            $byId[$entry->id] = $entry;
        }
        $ancestors = null === $parentId ? [] : $this->trees->breadcrumb($root, $parentId);
        $paths = [];

        foreach ($slugs as $locale => $slug) {
            $parts = [];

            foreach ($ancestors as $ancestor) {
                $part = $this->segment($owners[$ancestor->id] ?? null, $byId[$ancestor->id] ?? null, $locale);

                if (false === $part) {
                    continue 2;
                }

                if (null !== $part) {
                    $parts[] = $part;
                }
            }
            $parts[] = $slug['slug'];
            $paths[$locale] = '/' . $locale . '/' . implode('/', $parts);
        }

        return $paths;
    }

    /** Check the prospective owner before transferring a shared Page to another appearance. */
    public function guardOwner(ManagedPage $page, string $root, string $entry): void
    {
        $protected = array_filter($page->slugs, fn (string $locale): bool => !$this->localized->editable($locale), ARRAY_FILTER_USE_KEY);

        if ([] === $protected) {
            return;
        }
        $parent = $this->trees->subtree($root, $entry)[0]->parentId;
        $before = $this->localizedPaths()[$page->id] ?? [];
        $after = $this->proposal($root, $parent, $protected);

        foreach ($protected as $locale => $_) {
            if (($before[$locale] ?? null) !== ($after[$locale] ?? null)) {
                throw new Rejected(Rejection::RouteCollision, members: ['locale' => $locale, 'pageId' => $page->id]);
            }
        }
    }

    public function revision(): string
    {
        $roots = [];

        foreach ($this->roots->roots() as $root) {
            $roots[$root->id] = $this->entries->revision($root->id) ?? 0;
        }
        ksort($roots);
        $pages = array_map(static fn (ManagedPage $page): array => [$page->id, $page->version], $this->pages->all());

        return hash('sha256', json_encode([$roots, $pages], \JSON_THROW_ON_ERROR));
    }

    /** @param array<string, array<string, string>> $before
     * @param array<string, array<string, string>> $publicBefore
     * @param array<string, ?string> $contentBefore */
    public function confirmChanges(array $before, bool $confirmed, array $publicBefore, array $contentBefore = []): void
    {
        $after = $this->paths(validateReserved: true);
        $publicAfter = $this->paths(true);
        $groups = $this->groups();

        if (!$confirmed) {
            foreach ($publicBefore as $id => $locales) {
                foreach ($locales as $locale => $path) {
                    $withdrawn = !isset($publicAfter[$id][$locale]) && (isset($groups[$id]) || !isset($after[$id]));

                    if (($before[$id][$locale] ?? null) !== ($after[$id][$locale] ?? null) || $withdrawn) {
                        throw new Rejected(Rejection::Validation, violations: [['field' => 'slugs', 'code' => 'route_confirmation']]);
                    }
                }
            }
        }
        $this->rememberChanges($publicBefore, $publicAfter, $contentBefore);
        $claims = [];
        $contentAfter = $this->contentIds();

        foreach ($after as $id => $locales) {
            foreach ($locales as $locale => $path) {
                if (($before[$id][$locale] ?? null) !== $path || ($contentBefore[$id] ?? null) !== ($contentAfter[$id] ?? null)) {
                    $claims[] = ['locale' => $locale, 'path' => $path, 'owner' => $id, 'contentId' => $contentAfter[$id] ?? null];
                }
            }
        }
        $this->history?->claim('page', $claims);
    }

    /** @return array<string, ?string> */
    public function contentIds(): array
    {
        return array_column(array_map(static fn (ManagedPage $page): array => ['id' => $page->id, 'contentId' => $page->contentId], $this->pages->all()), 'contentId', 'id');
    }

    /** @param array<string, array<string, string>> $before
     * @param array<string, array<string, string>> $after
     * @param array<string, ?string> $contentBefore */
    public function rememberChanges(array $before, array $after, array $contentBefore): void
    {
        $records = [];
        $contentAfter = $this->contentIds();

        foreach ($before as $id => $locales) {
            foreach ($locales as $locale => $path) {
                if (($after[$id][$locale] ?? null) !== $path || ($contentBefore[$id] ?? null) !== ($contentAfter[$id] ?? null)) {
                    $records[] = ['locale' => $locale, 'path' => $path, 'owner' => $id, 'contentId' => $contentBefore[$id] ?? null];
                }
            }
        }
        $this->history?->remember('page', $records);
    }

    /** @return array<string,string> Current and previously public languages of this placement. */
    public function protectedPaths(ManagedPage $page): array
    {
        $protected = $this->paths(true, onlyContent: $page->contentId)[$page->id] ?? [];

        foreach ($this->paths()[$page->id] ?? [] as $locale => $path) {
            if (!isset($protected[$locale]) && $this->history?->get('page', $locale, $path)?->owner === $page->id) {
                $protected[$locale] = $path;
            }
        }

        return $protected;
    }

    public function validatePostPath(string $locale, string $address): void
    {
        $path = substr($address, strlen($locale) + 2);

        if ($this->reserved->contains($path, $locale) || strlen($path) > PageRouteCollector::MAX_PATH_BYTES) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'slug', 'code' => 'invalid']]);
        }
    }

    public function rememberContent(string $contentId): void
    {
        $placements = array_filter($this->pages->all(), static fn (ManagedPage $page): bool => 'page' === $page->kind && $page->contentId === $contentId);

        if ([] === $placements) {
            return;
        }
        $available = $this->content->available($contentId);

        if ([] === $available) {
            return;
        }
        $paths = $this->paths(true, onlyContent: $contentId);
        $records = [];

        foreach ($placements as $page) {
            foreach ($paths[$page->id] ?? [] as $locale => $path) {
                if (\in_array($locale, $available, true)) {
                    $records[] = ['locale' => $locale, 'path' => $path, 'owner' => $page->id, 'contentId' => $contentId];
                }
            }
        }
        $this->history?->remember('page', $records);
    }

    /** Published entries below a Group, in tree order: Page, Listing and addressed Group ids that resolve publicly.
     * First level stops at the nearest published descendants; hidden entries and their subtrees are skipped.
     *
     * @param array<string, array<string, string>> $publicPaths
     *
     * @return list<string> */
    public function descendants(string $groupEntryId, string $locale, array $publicPaths, bool $allLevels): array
    {
        $owners = $this->owners();

        foreach ($this->roots->roots() as $root) {
            $byId = $children = [];

            foreach ($this->entries->entries($root->id) as $entry) {
                $byId[$entry->id] = $entry;
            }

            foreach ($this->trees->nodes($root->id) as $node) {
                $children[$node->parentId ?? 'root'][] = $node->id;
            }

            if (!isset($byId[$groupEntryId])) {
                continue;
            }
            $out = [];
            $this->collect($groupEntryId, $locale, $allLevels, $children, $byId, $owners, $publicPaths, $out);

            return $out;
        }

        return [];
    }

    /** Addressed Groups by default; history also asks for disabled addresses to distinguish withdrawal from deletion.
     * @return array<string, NavigationEntry> */
    public function groups(bool $addressedOnly = true): array
    {
        $groups = [];

        foreach ($this->roots->roots() as $root) {
            foreach ($this->entries->entries($root->id) as $entry) {
                if ('group' === $entry->targetType && (!$addressedOnly || self::addressed($entry))) {
                    $groups[$entry->id] = $entry;
                }
            }
        }

        return $groups;
    }

    /** Listing Pages below this Listing's own placement (without itself), for the "include sub-listings" option.
     * @return list<string> */
    public function subListings(string $pageId): array
    {
        $owners = $this->owners();
        $page = $this->pages->get($pageId);

        if (!$page instanceof ManagedPage) {
            return [];
        }

        foreach ($this->roots->roots() as $root) {
            foreach ($this->trees->nodes($root->id) as $node) {
                if ($node->id !== $page->ownerId) {
                    continue;
                }
                $byId = $children = [];

                foreach ($this->entries->entries($root->id) as $entry) {
                    $byId[$entry->id] = $entry;
                }

                foreach ($this->trees->subtree($root->id, $node->id) as $position) {
                    $children[$position->parentId ?? 'root'][] = $position->id;
                }
                $ids = [];
                $walk = function (string $parent) use (&$walk, &$ids, $children, $byId, $owners): void {
                    foreach ($children[$parent] ?? [] as $id) {
                        if (!($byId[$id]->visible ?? false)) {
                            continue; // Like the public tree: a hidden entry takes its subtree with it.
                        }
                        $sub = $owners[$id] ?? null;

                        if ($sub instanceof ManagedPage && 'listing' === $sub->kind && $sub->published) {
                            $ids[] = $sub->id;
                        }
                        $walk($id);
                    }
                };
                $walk($node->id);

                return $ids;
            }
        }

        return [];
    }

    /** Locales in which an addressed Group has no name (so no address segment) although a published Page or Listing below it has its own address:
     * those entries get no address in that language. Keyed by Group entry id; Groups without a gap are absent.
     *
     * @return array<string, list<string>> */
    public function missingLocales(): array
    {
        $owners = $this->owners();
        $available = $missing = [];

        foreach ($this->roots->roots() as $root) {
            $byId = [];

            foreach ($this->entries->entries($root->id) as $entry) {
                $byId[$entry->id] = $entry;
            }

            foreach ($this->trees->nodes($root->id) as $node) {
                $group = $byId[$node->id] ?? null;

                if (!$group instanceof NavigationEntry || !self::addressed($group)) {
                    continue;
                }

                foreach ($this->trees->subtree($root->id, $node->id) as $position) {
                    $page = $owners[$position->id] ?? null;

                    if (!$page instanceof ManagedPage || ('listing' === $page->kind && !$page->published)) {
                        continue;
                    }

                    foreach (array_keys($page->slugs) as $locale) {
                        if (isset($group->address['slugs'][$locale]) || \in_array($locale, $missing[$node->id] ?? [], true)) {
                            continue;
                        }

                        if ('page' === $page->kind) {
                            $content = $page->contentId ?? '';
                            $available[$content] ??= $this->content->available($content);

                            if (!\in_array($locale, $available[$content], true)) {
                                continue;
                            }
                        }
                        $missing[$node->id][] = $locale;
                    }
                }
            }
        }

        return array_map(static function (array $locales): array {
            sort($locales);

            return $locales;
        }, $missing);
    }

    public static function addressed(NavigationEntry $entry): bool
    {
        return 'group' === $entry->targetType && true === ($entry->address['enabled'] ?? false);
    }

    /** @return array<string, ManagedPage> */
    private function owners(): array
    {
        $owners = [];

        foreach ($this->pages->all() as $page) {
            $owners[$page->ownerId] = $page;
        }

        return $owners;
    }

    /** One URL segment contributed by an ancestor: a string, null when it contributes none (Group off, Link, Header/Footer root), false when its language is missing.
     */
    private function segment(?ManagedPage $page, ?NavigationEntry $entry, string $locale): string|false|null
    {
        return self::segmentOf($page, $entry, $locale);
    }

    private static function segmentOf(?ManagedPage $page, ?NavigationEntry $entry, string $locale): string|false|null
    {
        if ($page instanceof ManagedPage) {
            return $page->slugs[$locale]['slug'] ?? false;
        }

        if ($entry instanceof NavigationEntry && self::addressed($entry)) {
            return $entry->address['slugs'][$locale]['slug'] ?? false;
        }

        return null;
    }

    /** A Group address only exists publicly while something published sits below it; deepest Groups first.
     * @param array<string, array<string, string>> $paths
     * @param list<array{string, string, string, string}> $groups
     * @param array<string, ManagedPage> $owners */
    private function publishGroups(array &$paths, array $groups, array $owners): void
    {
        $index = [];

        foreach (array_reverse($groups) as [$root, $nodeId, $locale, $path]) {
            if (!isset($index[$root])) {
                $byId = $children = [];

                foreach ($this->entries->entries($root) as $entry) {
                    $byId[$entry->id] = $entry;
                }

                foreach ($this->trees->nodes($root) as $node) {
                    $children[$node->parentId ?? 'root'][] = $node->id;
                }
                $index[$root] = [$children, $byId];
            }
            [$children, $byId] = $index[$root];
            $out = [];
            $this->collect($nodeId, $locale, false, $children, $byId, $owners, $paths, $out);

            if ([] !== $out) {
                $paths[$nodeId][$locale] = $path;
            }
        }
    }

    /** @param array<string, list<string>> $children
     * @param array<string, NavigationEntry> $byId
     * @param array<string, ManagedPage> $owners
     * @param array<string, array<string, string>> $paths
     * @param list<string> $out */
    private function collect(string $node, string $locale, bool $all, array $children, array $byId, array $owners, array $paths, array &$out): void
    {
        foreach ($children[$node] ?? [] as $child) {
            $entry = $byId[$child] ?? null;

            if (!$entry instanceof NavigationEntry || !$entry->visible) {
                continue;
            }
            $subject = (isset($owners[$child]) ? $owners[$child]->id : null) ?? (self::addressed($entry) ? $child : null);

            if (null !== $subject && isset($paths[$subject][$locale])) {
                $out[] = $subject;

                if (!$all) {
                    continue;
                }
            }
            $this->collect($child, $locale, $all, $children, $byId, $owners, $paths, $out);
        }
    }
}
