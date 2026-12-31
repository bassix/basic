<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermTranslation;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\TreeRootStore;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Shared\Domain\TreeRoot;
use App\Core\Shared\Domain\TreeStructure;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * @phpstan-type TaxonomyAdmin array{id: string, kind: string, trashed: bool, parentId: ?string, sortOrder: int, depth: int, translations: list<array{locale: string, name: string, slug: string}>, postCount: int, childCount: int, usageRevision: string, paths: array<string, ?string>, missingAncestors: array<string, list<string>>, rootKey: ?string, rootLabels: array<string, string>}
 * @phpstan-type TaxonomyPublic array{id: string, kind: string, locale: string, name: string, slug: string, path: string, href: string, breadcrumbs: list<array{id: string, name: string, href: string}>, alternates: list<array{locale: string, path: string}>, redirectPath: ?string}
 * @phpstan-type PublicTag array{id: string, kind: string, locale: string, name: string, slug: string, path: string, href: string, breadcrumbs: list<array{id: string, name: string, href: string}>, alternates: list<array{locale: string, path: string}>, redirectPath: ?string, count: int}
 * @phpstan-type TaxonomyData array{terms: array<string, Term>, translations: array<string, array<string, TermTranslation>>, nodes: array<string, TreePosition>, rootKeys: array<string, string>, roots: array<string, TreeRoot>, orders: array<string,int>}
 */
final readonly class ReadTaxonomy
{
    public function __construct(private BlogRepository $blog, private TaxonomyRepository $taxonomy, private Trees $trees, private Clock $clock, private TreeRootStore $roots, private SiteLanguages $languages = new SiteLanguages())
    {
    }

    public function kind(string $collection): TaxonomyType
    {
        return match ($collection) {
            'categories' => TaxonomyType::Category,
            'tags'       => TaxonomyType::Tag,
            default      => throw new \InvalidArgumentException('Unknown taxonomy.'),
        };
    }

    /** @param (\Closure(): array<string, array<string, string>>)|null $tagPaths
     * @return array<string, mixed> */
    public function items(string $collection, string $locale = 'en', bool $admin = false, ?string $root = null, ?\Closure $tagPaths = null, bool $trash = false): array
    {
        if (!\in_array($locale, BlogContent::LOCALES, true) || (!$admin && !$this->languages->allows($locale))) {
            throw new NotFoundHttpException();
        }
        $tagPaths = $tagPaths?->__invoke() ?? [];
        $kind = $this->kind($collection);

        if (null !== $root) {
            if (TaxonomyType::Category !== $kind) {
                throw new Rejected(Rejection::InvalidRequest);
            }
            $this->requireRoot($root);
        }
        $data = $this->data($kind);
        $counts = $this->taxonomy->counts($kind, $admin ? null : $locale, $admin ? null : $this->clock->now(), !$admin);
        $trashed = $admin ? $this->taxonomy->trashedPostCounts($kind) : [];
        $items = [];

        foreach ($data['terms'] as $term) {
            if ($term->trashed !== ($admin && $trash)) {
                continue;
            }

            if (null !== $root && ($data['rootKeys'][$term->id] ?? null) !== $root) {
                continue;
            }
            $availability = $this->availability($term, $locale, $data);
            $translation = $data['translations'][$term->id][$locale] ?? null;

            if (!$admin && (null === $availability['path'] || !$translation instanceof TermTranslation)) {
                continue;
            }

            if (!$admin && TaxonomyType::Tag === $kind) {
                if (0 < ($counts[$term->id] ?? 0)) {
                    $href = $tagPaths[$term->id][$locale] ?? '/' . $locale . '/blog/tag/' . $translation->slug;
                    $items[] = ['id' => $term->id, 'kind' => $kind->value, 'locale' => $locale, 'name' => $translation->name, 'slug' => $translation->slug, 'path' => $translation->slug, 'parentId' => null, 'sortOrder' => $term->sortOrder, 'depth' => 0, 'count' => $counts[$term->id], 'href' => $href];
                }

                continue;
            }
            $position = $data['nodes'][$term->id] ?? null;
            $base = ['id' => $term->id, 'kind' => $kind->value, 'parentId' => $position?->parentId, 'sortOrder' => $position->sortOrder ?? $term->sortOrder, 'depth' => $position->depth ?? 0];
            $items[] = $admin
                ? [...$base, 'sortOrder' => $data['orders'][$term->id], 'trashed' => $term->trashed, 'rootKey' => $data['rootKeys'][$term->id] ?? null, 'rootLabels' => isset($data['rootKeys'][$term->id]) ? $data['roots'][$data['rootKeys'][$term->id]]->labels : [], 'translations' => $this->translations($term, $data), 'postCount' => ($counts[$term->id] ?? 0) + ($trashed[$term->id] ?? 0), ...(isset($trashed[$term->id]) ? ['trashedPostCount' => $trashed[$term->id]] : []), 'childCount' => \count($this->childIds($term->id, $data)), 'isDefault' => TaxonomyType::Category === $kind && Term::DEFAULT_ID === $term->id, ...$this->warnings($term, $data)]
                : [...$base, 'locale' => $locale, 'name' => $translation->name, 'slug' => $translation->slug, 'path' => $availability['path'], 'count' => $counts[$term->id] ?? 0];
        }

        return ['items' => $items];
    }

    /** Flat admin window; the existing complete catalogue stays available for tree navigation and pickers.
     * @param array<string,mixed> $query
     *
     * @return array{items:list<array<string,mixed>>,total:int,page:int,pages:int,pageSize:int,unusedCount:int}
     */
    public function page(string $collection, AdminListWindow $window, array $query, ?string $root, bool $trash = false): array
    {
        $locale = $query['locale'] ?? 'en';
        $search = $query['q'] ?? '';
        $sort = $query['sort'] ?? 'name';
        $unused = $query['unused'] ?? '0';

        if (!is_string($locale) || !in_array($locale, BlogContent::LOCALES, true) || !is_string($search) || mb_strlen($search) > 100 || !in_array($sort, ['name', 'usage'], true) || !in_array($unused, ['0', '1'], true)) {
            throw new Rejected(Rejection::Validation);
        }
        $kind = $this->kind($collection);
        $all = $this->items($collection, $locale, true, $root, trash: $trash)['items'];
        $fold = static function (string $value) use ($kind): string {
            $value = mb_strtolower($value);

            $normalized = \Normalizer::normalize($value, \Normalizer::FORM_D);

            return TaxonomyType::Tag === $kind ? (preg_replace('/\p{M}/u', '', false === $normalized ? $value : $normalized) ?? $value) : $value;
        };
        $needle = $fold(trim($search));
        $unusedCount = count(array_filter($all, static fn (array $row): bool => 0 === $row['postCount']));
        $items = array_values(array_filter($all, static function (array $row) use ($unused, $needle, $fold): bool {
            if ('1' === $unused && 0 !== $row['postCount']) {
                return false;
            }

            foreach ($row['translations'] as $translation) {
                if (str_contains($fold($translation['name'] . ' ' . $translation['slug']), $needle)) {
                    return true;
                }
            }

            return '' === $needle;
        }));

        if (TaxonomyType::Tag === $kind) {
            $name = static function (array $row) use ($locale): string {
                foreach ($row['translations'] as $translation) {
                    if ($translation['locale'] === $locale) {
                        return $translation['name'];
                    }
                }

                return $row['translations'][0]['name'] ?? '';
            };
            usort($items, static function (array $a, array $b) use ($sort, $name): int {
                $usage = 'usage' === $sort ? $b['postCount'] <=> $a['postCount'] : 0;
                $order = 0 === $usage ? strnatcasecmp($name($a), $name($b)) : $usage;

                return 0 === $order ? strcmp($a['id'], $b['id']) : $order;
            });
        }
        $total = count($items);

        return ['items' => $window->slice($items), 'total' => $total, 'page' => $window->page, 'pages' => $window->pages($total), 'pageSize' => $window->size, 'unusedCount' => $unusedCount];
    }

    /** @return TaxonomyAdmin */
    public function admin(string $collection, string $id, ?string $root = null): array
    {
        $kind = $this->kind($collection);

        if (null !== $root && (TaxonomyType::Category !== $kind || $this->requireRoot($root)->id !== $this->rootOf($id))) {
            throw new NotFoundHttpException();
        }
        $data = $this->data($kind);
        $term = $data['terms'][$id] ?? throw new NotFoundHttpException();
        $translations = $this->translations($term, $data);
        $children = $this->childIds($id, $data);
        $members = $this->taxonomy->members($kind, $id);
        $position = $data['nodes'][$id] ?? null;

        return ['rootKey'   => $data['rootKeys'][$id] ?? null, 'rootLabels' => isset($data['rootKeys'][$id]) ? $data['roots'][$data['rootKeys'][$id]]->labels : [], 'id' => $id, 'kind' => $kind->value, 'trashed' => $term->trashed, 'parentId' => $position?->parentId, 'sortOrder' => $data['orders'][$id], 'depth' => $position->depth ?? 0, 'translations' => $translations, 'postCount' => \count($members), 'childCount' => \count($children),
            'usageRevision' => hash('sha256', json_encode([$id, $term->trashed, $translations, $position?->parentId, $children, $members], \JSON_THROW_ON_ERROR)), ...$this->warnings($term, $data)];
    }

    /** @return array<string, array<string, string>> locale -> category ID -> current path */
    public function paths(): array
    {
        $data = $this->data(TaxonomyType::Category);
        $paths = [];

        foreach (BlogContent::LOCALES as $locale) {
            foreach ($data['terms'] as $term) {
                $path = $this->availability($term, $locale, $data)['path'];

                if (null !== $path) {
                    $paths[$locale][$term->id] = $path;
                }
            }
        }

        return $paths;
    }

    /** Public navigation references reuse the current translated ancestry, never stored old slugs.
     * @return list<array{id: string, labels: array<string, string>, paths: array<string, string>}> */
    public function navigationTargets(): array
    {
        $data = $this->data(TaxonomyType::Category);
        $items = [];

        foreach ($data['terms'] as $term) {
            if ($term->trashed) {
                continue;
            }
            $labels = $paths = [];

            foreach (BlogContent::LOCALES as $locale) {
                $path = $this->availability($term, $locale, $data)['path'];
                $translation = $data['translations'][$term->id][$locale] ?? null;

                if (null !== $path && $translation instanceof TermTranslation) {
                    $labels[$locale] = $translation->name;
                    $paths[$locale] = $this->href($locale, $path);
                }
            }
            $items[] = ['id' => $term->id, 'labels' => $labels, 'paths' => $paths];
        }

        return $items;
    }

    /** @return array<string, string> category ID -> current path, with no translation fallback */
    public function pathsForLocale(string $locale, string $collection = 'categories'): array
    {
        $data = $this->data($this->kind($collection));
        $paths = [];

        foreach ($data['terms'] as $term) {
            $path = $this->availability($term, $locale, $data)['path'];

            if (null !== $path) {
                $paths[$term->id] = $path;
            }
        }

        return $paths;
    }

    /** Resolve a current localized path first, then history directly to a live translated target.
     * @param (\Closure(): array<string, array<string, string>>)|null $tagPaths
     *
     * @return ($collection is 'tags' ? PublicTag : TaxonomyPublic) */
    public function resolve(string $collection, string $locale, string $value, bool $allowId = false, ?\Closure $tagPaths = null): array
    {
        if (!\in_array($locale, BlogContent::LOCALES, true) || (!$allowId && !$this->languages->allows($locale)) || \strlen($value) > 16384 || 1 !== preg_match('~^[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)*$~D', $value)) {
            throw new NotFoundHttpException();
        }
        $kind = $this->kind($collection);

        if (TaxonomyType::Tag === $kind && (strlen($value) > 160 || str_contains($value, '/'))) {
            throw new NotFoundHttpException();
        }
        $tagPaths = $tagPaths?->__invoke() ?? [];
        $data = $this->data($kind);
        $term = null;

        foreach ($data['terms'] as $candidate) {
            if ($this->availability($candidate, $locale, $data)['path'] === $value) {
                $term = $candidate;

                break;
            }
        }

        if (null === $term && $allowId) {
            $term = $data['terms'][$value] ?? null;
        }

        if (null === $term && TaxonomyType::Category === $kind) {
            foreach (str_contains($value, '/') ? ['path'] : ['path', 'flat'] as $source) {
                $owner = $this->taxonomy->alias($locale, $value, $source);

                if (null !== $owner) {
                    $term = $data['terms'][$owner] ?? throw new NotFoundHttpException();

                    break;
                }
            }
        }

        if (null === $term && TaxonomyType::Tag === $kind) {
            $owner = $this->taxonomy->alias($locale, $value, 'slug');
            $renamed = null !== $owner;
            $owner ??= $this->taxonomy->alias($locale, $value, 'tag');
            $term = $data['terms'][$owner ?? ''] ?? null;

            if ($term instanceof Term) {
                // A rename keeps its language; merges retain their existing language fallback.
                foreach ($renamed ? [$locale] : array_unique([$locale, ...BlogContent::LOCALES]) as $available) {
                    if ($this->languages->allows($available) && null !== $this->availability($term, $available, $data)['path'] && 0 < ($this->taxonomy->counts(TaxonomyType::Tag, $available, $this->clock->now())[$term->id] ?? 0)) {
                        return $this->tagRecord($term, $available, $data, true, $tagPaths);
                    }
                }
            }
        }

        if (!$term instanceof Term || null === $this->availability($term, $locale, $data)['path']) {
            throw new NotFoundHttpException();
        }

        return TaxonomyType::Tag === $kind ? $this->tagRecord($term, $locale, $data, $value !== $data['translations'][$term->id][$locale]->slug, $tagPaths) : $this->publicRecord($term, $locale, $data, $value);
    }

    /** @return list<string> */
    public function selectionIds(string $collection, string $locale, string $value, bool $admin = false): array
    {
        $kind = $this->kind($collection);

        if ($admin) {
            $term = $this->blog->term($value);

            if (!$term instanceof Term || $term->kind !== $kind || $term->trashed) {
                throw new NotFoundHttpException();
            }
            $id = $term->id;
        } else {
            $id = $this->resolve($collection, $locale, $value, true)['id'];
        }

        if (TaxonomyType::Tag === $kind) {
            return [$id];
        }
        $live = [];

        foreach ($this->blog->terms($kind) as $candidate) {
            if (!$candidate->trashed) {
                $live[$candidate->id] = true;
            }
        }

        return array_values(array_map(static fn (TreePosition $node): string => $node->id, array_filter($this->trees->subtree($this->rootOf($id), $id), static fn (TreePosition $node): bool => isset($live[$node->id]))));
    }

    /** Only nonempty public taxonomy pages enter the sitemap.
     * @return list<array{path: string, locale: string, alternates: list<array{locale: string, path: string}>}> */
    public function sitemap(): array
    {
        $result = [];

        foreach ([TaxonomyType::Category] as $kind) {
            $data = $this->data($kind);

            foreach (array_filter(BlogContent::LOCALES, $this->languages->allows(...)) as $locale) {
                $counts = $this->taxonomy->counts($kind, $locale, $this->clock->now(), true);

                foreach ($data['terms'] as $term) {
                    if (0 < ($counts[$term->id] ?? 0) && null !== $this->availability($term, $locale, $data)['path']) {
                        $record = $this->publicRecord($term, $locale, $data);
                        $result[] = ['path' => $record['href'], 'locale' => $locale, 'alternates' => $record['alternates']];
                    }
                }
            }
        }

        return $result;
    }

    public function rootOf(string $id): string
    {
        $key = $this->taxonomy->tree($id) ?? throw new NotFoundHttpException();
        $this->requireRoot($key);

        return $key;
    }

    public function requireRoot(string $key): TreeRoot
    {
        if (1 !== preg_match('/^[a-z][a-z0-9:._-]{0,63}$/D', $key)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $root = $this->roots->find($key);

        if (!$root instanceof TreeRoot || TaxonomyRoots::CONSUMER !== $root->consumer || TaxonomyRoots::PURPOSE !== $root->purpose) {
            throw new NotFoundHttpException();
        }

        return $root;
    }

    /** @param TaxonomyData $data
     * @return TaxonomyPublic */
    private function publicRecord(Term $term, string $locale, array $data, ?string $requested = null): array
    {
        $path = $this->availability($term, $locale, $data)['path'] ?? throw new NotFoundHttpException();
        $row = $data['translations'][$term->id][$locale];

        $href = $this->href($locale, $path);
        $ids = [$term->id];
        $node = $data['nodes'][$term->id] ?? null;

        while (null !== $node && null !== $node->parentId) {
            array_unshift($ids, $node->parentId);
            $node = $data['nodes'][$node->parentId];
        }
        $breadcrumbs = [];

        foreach ($ids as $id) {
            $ancestor = $data['terms'][$id] ?? throw new Rejected(Rejection::StoreUnavailable);
            $ancestorPath = $this->availability($ancestor, $locale, $data)['path'] ?? throw new NotFoundHttpException();
            $breadcrumbs[] = ['id' => $id, 'name' => $data['translations'][$id][$locale]->name, 'href' => $this->href($locale, $ancestorPath)];
        }
        $alternates = [];

        foreach (array_filter(BlogContent::LOCALES, $this->languages->allows(...)) as $alternate) {
            $alternatePath = $this->availability($term, $alternate, $data)['path'];

            if (null !== $alternatePath) {
                $alternates[] = ['locale' => $alternate, 'path' => $this->href($alternate, $alternatePath)];
            }
        }

        return ['id' => $term->id, 'kind' => $term->kind->value, 'locale' => $locale, 'name' => $row->name, 'slug' => $row->slug, 'path' => $path, 'href' => $href, 'breadcrumbs' => $breadcrumbs, 'alternates' => $alternates, 'redirectPath' => null !== $requested && $requested !== $path ? $href : null];
    }

    /** @param TaxonomyData $data
     * @param array<string, array<string, string>> $tagPaths
     *
     * @return PublicTag */
    private function tagRecord(Term $term, string $locale, array $data, bool $redirect, array $tagPaths): array
    {
        $row = $data['translations'][$term->id][$locale];
        $count = $this->taxonomy->counts(TaxonomyType::Tag, $locale, $this->clock->now())[$term->id] ?? 0;

        if (0 === $count) {
            throw new NotFoundHttpException();
        }

        $href = $tagPaths[$term->id][$locale] ?? '/' . $locale . '/blog/tag/' . $row->slug;
        $alternates = [];

        foreach (array_filter(BlogContent::LOCALES, $this->languages->allows(...)) as $alternate) {
            $translation = $data['translations'][$term->id][$alternate] ?? null;

            if ($translation instanceof TermTranslation) {
                $alternates[] = ['locale' => $alternate, 'path' => $tagPaths[$term->id][$alternate] ?? '/' . $alternate . '/blog/tag/' . $translation->slug];
            }
        }

        return ['id' => $term->id, 'kind' => $term->kind->value, 'locale' => $locale, 'name' => $row->name, 'slug' => $row->slug, 'path' => $row->slug, 'href' => $href, 'breadcrumbs' => [['id' => $term->id, 'name' => $row->name, 'href' => $href]], 'alternates' => $alternates, 'redirectPath' => $redirect ? $href : null, 'count' => $count];
    }

    private function href(string $locale, string $path): string
    {
        return '/' . $locale . '/blog/category/' . $path;
    }

    /** @return TaxonomyData */
    private function data(TaxonomyType $kind): array
    {
        $terms = [];

        foreach ($this->blog->terms($kind) as $term) {
            $terms[$term->id] = $term;
        }
        $translations = [];

        foreach ($this->taxonomy->translations($kind) as $translation) {
            $translations[$translation->termId][$translation->locale] = $translation;
        }
        $nodes = $rootKeys = $roots = [];

        if (TaxonomyType::Category === $kind) {
            foreach ($this->roots->roots(TaxonomyRoots::CONSUMER) as $root) {
                if (TaxonomyRoots::PURPOSE !== $root->purpose) {
                    throw new Rejected(Rejection::StoreUnavailable);
                }
                $roots[$root->id] = $root;
            }

            foreach ($this->trees->forests(array_keys($roots)) as $key => $positions) {
                if ([] !== new TreeStructure($positions)->violations()) {
                    throw new Rejected(Rejection::StoreUnavailable);
                }

                foreach ($positions as $position) {
                    $nodes[$position->id] = $position;
                    $rootKeys[$position->id] = $key;
                }
            }

            foreach ($terms as $term) {
                if ($term->nodeId !== $term->id || !isset($nodes[$term->id])) {
                    throw new Rejected(Rejection::StoreUnavailable);
                }
            }
            uasort($terms, static fn (Term $a, Term $b): int => [$roots[$rootKeys[$a->id]]->sortOrder, $nodes[$a->id]->lft] <=> [$roots[$rootKeys[$b->id]]->sortOrder, $nodes[$b->id]->lft]);
        }

        $orders = $siblings = [];

        foreach ($terms as $term) {
            $node = $nodes[$term->id] ?? null;

            if (null === $node) {
                $orders[$term->id] = $term->sortOrder;

                continue;
            }
            $group = $rootKeys[$term->id] . '|' . ($node->parentId ?? '');
            $orders[$term->id] = $siblings[$group] ?? 0;

            if (!$term->trashed) {
                $siblings[$group] = $orders[$term->id] + 1;
            }
        }

        return ['terms' => $terms, 'translations' => $translations, 'nodes' => $nodes, 'rootKeys' => $rootKeys, 'roots' => $roots, 'orders' => $orders];
    }

    /** @param TaxonomyData $data
     * @return array{path: ?string, missingAncestorIds: list<string>} */
    private function availability(Term $term, string $locale, array $data): array
    {
        $segments = [];
        $missing = [];
        $id = $term->id;
        $ownTranslation = isset($data['translations'][$id][$locale]);

        while (null !== $id) {
            if ($data['terms'][$id]->trashed) {
                return ['path' => null, 'missingAncestorIds' => $missing];
            }
            $translation = $data['translations'][$id][$locale] ?? null;

            if ($translation instanceof TermTranslation) {
                array_unshift($segments, $translation->slug);
            } elseif ($id !== $term->id) {
                $missing[] = $id;
            }
            $id = $data['nodes'][$id]->parentId ?? null;
        }

        return ['path' => $ownTranslation && [] === $missing ? implode('/', $segments) : null, 'missingAncestorIds' => $missing];
    }

    /** @param TaxonomyData $data
     * @return array{paths: array<string, ?string>, missingAncestors: array<string, list<string>>} */
    private function warnings(Term $term, array $data): array
    {
        $paths = [];
        $missing = [];

        foreach (BlogContent::LOCALES as $locale) {
            $state = $this->availability($term, $locale, $data);
            $paths[$locale] = $state['path'];
            $missing[$locale] = $state['missingAncestorIds'];
        }

        return ['paths' => $paths, 'missingAncestors' => $missing];
    }

    /** @param TaxonomyData $data
     * @return list<array{locale: string, name: string, slug: string}> */
    private function translations(Term $term, array $data): array
    {
        return array_values(array_map(static fn (TermTranslation $translation): array => ['locale' => $translation->locale, 'name' => $translation->name, 'slug' => $translation->slug], $data['translations'][$term->id] ?? []));
    }

    /** @param TaxonomyData $data
     * @return list<string> */
    private function childIds(string $id, array $data): array
    {
        return array_values(array_map(static fn (TreePosition $node): string => $node->id, array_filter($data['nodes'], static fn (TreePosition $node): bool => $node->parentId === $id)));
    }
}
