<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\AddressHistory;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\ContentContacts;
use App\Core\Shared\Domain\PublicAddress;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Domain\Settings;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpKernel\Exception\GoneHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

/** @phpstan-import-type Projection from ListingTags
 * @phpstan-import-type Selection from ListingTags */
final readonly class ReadPages implements PageDiscovery
{
    public function __construct(private PageStore $pages, private PageRoutes $routes, private ReadNavigation $navigation, private PageContent $content, private NavigationRoots $roots, private Trees $trees, #[Autowire('%env(APP_PUBLIC_BASE_URL)%')] private string $publicBaseUrl, private ListingTags $topics, private SiteLanguages $languages = new SiteLanguages(), private ?AuthorizationCheckerInterface $authorization = null, private ?AddressHistory $history = null)
    {
    }

    /** @return array<string, mixed> */
    public function admin(string $root, ?string $selectedId = null): array
    {
        $choices = $this->navigation->structurePages($root);
        $state = $this->navigation->admin($root, array_column($choices ?? [], 'labels', 'id'));
        $paths = $this->routes->paths();

        return [...$state, 'routesRevision' => $this->routes->revision(), 'selectedId' => $selectedId, 'pages' => $choices ?? array_map(fn (ManagedPage $page): array => ['id' => $page->id, 'ownerId' => $page->ownerId, 'kind' => $page->kind, 'labels' => $page->labels, 'slugs' => $page->slugs, 'contentId' => $page->contentId, 'contentTrashed' => true === $this->authorization?->isGranted('blog.read') && null !== $page->contentId ? (bool) ($this->content->row($page->contentId)['trashed'] ?? false) : null, 'members' => $page->members, 'listing' => $page->listing, 'published' => $page->published, 'includeSubListings' => $page->includeSubListings, 'version' => $page->version, 'paths' => $paths[$page->id] ?? []], $this->pages->all())];
    }

    /** @return array<string, mixed> */
    public function resolve(string $locale, string $path, int $number = 1): array
    {
        if (!\in_array($locale, Settings::LOCALES, true) || !$this->languages->allows($locale) || $number < 1 || $number > 999999 || \strlen($path) > 16384 || 1 !== preg_match('~^[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)*$~D', $path)) {
            throw new NotFoundHttpException();
        }

        if (1 === preg_match('~/tag/([^/]+)$~D', $path, $tagMatch) && strlen($tagMatch[1]) > 160) {
            throw new NotFoundHttpException();
        }
        $paths = $this->routes->paths(true);

        foreach ($this->pages->all() as $page) {
            if (($paths[$page->id][$locale] ?? null) !== $path) {
                continue;
            }
            $projection = $this->topics->project($paths, 'page' === $page->kind ? [$page->contentId ?? ''] : [], 'listing' === $page->kind ? $page : null);
            $alternates = $this->alternates($page->id, $paths);
            $result = ['id' => $page->id, 'kind' => $page->kind, 'name' => ContentContacts::omit($page->labels[$locale]), 'locale' => $locale, 'path' => $path, 'href' => '/' . $locale . '/' . $path, 'alternates' => $alternates, 'breadcrumbs' => $this->breadcrumbs($page, $locale, $paths, $this->routes->groups()), 'content' => null, 'items' => [], 'children' => [], 'total' => 0, 'page' => $number, 'pages' => 1, 'listing' => $page->listing, 'tags' => [], 'tag' => null, 'seo' => null];

            if ('page' === $page->kind) {
                $post = $this->content->published($page->contentId ?? '', $locale) ?? throw new NotFoundHttpException();
                $post['tags'] = $projection['pages'][$locale][$page->id] ?? [];
                $result['content'] = [...$post, 'pageId' => $page->id, 'slug' => $path, 'path' => $result['href'], 'alternates' => $alternates];
                // A Page with published subpages shows them as cards (first level, same rules as a Group overview).
                $result['children'] = $this->cards(array_slice($this->routes->descendants($page->ownerId, $locale, $paths, false), 0, 12), $locale, $paths, $this->routes->groups());
            } else {
                return $this->listing($page, $locale, $number, $paths, $projection, $result);
            }

            return $result;
        }

        $groups = $this->routes->groups(false);

        foreach ($groups as $id => $entry) {
            if (($paths[$id][$locale] ?? null) === $path && isset($entry->labels[$locale])) {
                return $this->group($id, $entry, $locale, $path, $number, $paths, $groups);
            }
        }

        if (1 === preg_match('~^(.+)/tag/([^/]+)$~D', $path, $match)) {
            $slug = $match[2];

            if (strlen($slug) > 160 || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $slug)) {
                throw new NotFoundHttpException();
            }

            foreach ($this->pages->all() as $listing) {
                if ('listing' !== $listing->kind || ($paths[$listing->id][$locale] ?? null) !== $match[1]) {
                    continue;
                }
                $projection = $this->topics->project($paths, listing: $listing);
                $tags = $projection['listings'][$listing->id][$locale] ?? [];
                $selected = array_find($tags, static fn (array $row): bool => $row['tag']['slug'] === $slug);

                if (null === $selected) {
                    $target = $this->content->tagAlias($locale, $slug);
                    $languages = null !== ($target['locale'] ?? null) ? [$target['locale']] : array_unique([$locale, 'en', ...Settings::LOCALES]);

                    foreach ($languages as $language) {
                        $destination = $projection['listings'][$listing->id][$language][$target['id'] ?? ''] ?? null;

                        if (null !== $destination && $destination['addressable']) {
                            return [...$this->listingBase($listing, $language, $paths), 'redirectTo' => $destination['tag']['href']];
                        }
                    }

                    // An unknown dynamic tag view must not swallow a formerly stored Page address.
                    break;
                }
                $base = $this->listingBase($listing, $locale, $paths);

                return $this->listing($listing, $locale, $number, $paths, $projection, $base, $selected);
            }
        }

        $address = $this->history?->get('page', $locale, $path);

        // A current draft owner wins, even if an earlier content once occupied the same placement.
        foreach ($this->routes->paths() as $currentId => $locales) {
            if (($locales[$locale] ?? null) === $path) {
                $page = $this->pages->get($currentId);

                if ($address?->owner === $currentId && null !== $address->contentId && (null === $page?->contentId || $page->contentId === $address->contentId) && $this->goneContent($address->contentId)) {
                    throw new GoneHttpException(headers: ['Cache-Control' => 'no-store']);
                }

                throw new NotFoundHttpException();
            }
        }

        if ($address instanceof PublicAddress) {
            if (null !== $address->contentId && $this->goneContent($address->contentId)) {
                throw new GoneHttpException(headers: ['Cache-Control' => 'no-store']);
            }
            $page = $this->pages->get($address->owner);
            $group = $groups[$address->owner] ?? null;

            $owner = $address->owner;

            // History follows reusable content once it has a public placement again.
            if ((!$page instanceof ManagedPage && null === $group) || ($page instanceof ManagedPage && $page->contentId !== $address->contentId)) {
                $replacement = null === $address->contentId ? null : array_find($this->pages->all(), static fn (ManagedPage $candidate): bool => 'page' === $candidate->kind && $candidate->contentId === $address->contentId && isset($paths[$candidate->id][$locale]));

                if (!$replacement instanceof ManagedPage) {
                    throw new NotFoundHttpException();
                }
                $owner = $replacement->id;
            }
            $target = $paths[$owner][$locale] ?? null;

            if (null !== $target) {
                return ['id' => $owner, 'kind' => 'page', 'name' => '', 'locale' => $locale, 'path' => $path, 'href' => '/' . $locale . '/' . $path, 'alternates' => [], 'breadcrumbs' => [], 'content' => null, 'items' => [], 'children' => [], 'total' => 0, 'page' => 1, 'pages' => 1, 'listing' => '', 'redirectTo' => '/' . $locale . '/' . $target];
            }
        }

        throw new NotFoundHttpException();
    }

    /** @return list<array{path: string, locale: string, alternates: list<array{locale: string, path: string}>}> */
    public function sitemap(): array
    {
        $paths = $this->routes->paths(true);
        $projection = $this->topics->project($paths);
        $rows = [];

        foreach ($this->pages->all() as $page) {
            if ('page' !== $page->kind) {
                continue;
            }

            $indexable = $this->content->available($page->contentId ?? '', true);

            foreach ($paths[$page->id] ?? [] as $locale => $path) {
                if (!in_array($locale, $indexable, true) || !$this->languages->allows($locale)) {
                    unset($paths[$page->id][$locale]);
                }
            }
        }

        $groups = $this->routes->groups();

        foreach ($paths as $id => $locales) {
            // A redirect-mode Group address only redirects; its target is listed itself.
            if ('redirect_first_child' === ($groups[$id]->address['mode'] ?? null)) {
                continue;
            }

            foreach ($locales as $locale => $path) {
                if (!$this->languages->allows($locale)) {
                    continue;
                }
                $rows[] = ['path' => '/' . $locale . '/' . $path, 'locale' => $locale, 'alternates' => $this->alternates($id, $paths)];
            }
        }

        foreach ($projection['listings'] as $id => $locales) {
            foreach ($locales as $locale => $tags) {
                foreach ($tags as $tagId => $row) {
                    if ($row['tag']['count'] >= ListingTags::INDEXABLE_POSTS && $row['addressable']) {
                        $rows[] = ['path' => $row['tag']['href'], 'locale' => $locale, 'alternates' => $this->topics->alternates($projection, $id, $tagId, ListingTags::INDEXABLE_POSTS)];
                    }
                }
            }
        }

        return $rows;
    }

    /** First nonempty, addressable tag view in stable listing order.
     * @return array<string, array<string, string>> tag id -> locale -> href */
    public function tagPaths(): array
    {
        $projection = $this->topics->project($this->routes->paths(true));
        $paths = [];

        foreach ($projection['listings'] as $locales) {
            foreach ($locales as $locale => $tags) {
                foreach ($tags as $id => $row) {
                    if ($row['addressable']) {
                        $paths[$id][$locale] ??= $row['tag']['href'];
                    }
                }
            }
        }

        return $paths;
    }

    /** @param list<array<string, mixed>> $posts
     * @return list<array<string, mixed>> */
    public function tagPosts(array $posts, string $locale): array
    {
        if ([] === $posts) {
            return [];
        }
        $ids = [];

        foreach ($posts as $post) {
            if (is_string($post['id'] ?? null)) {
                $ids[] = $post['id'];
            }
        }
        $projection = $this->topics->project($this->routes->paths(true), $ids);

        return array_map(static fn (array $post): array => [...$post, 'tags' => $projection['posts'][$locale][(string) $post['id']] ?? []], $posts);
    }

    public function feed(string $locale, ?string $listing = null): array
    {
        $selected = $this->resolve($locale, $listing ?? 'blog');
        $redirect = $selected['redirectTo'] ?? null;

        if (is_string($redirect)) {
            $selected = $this->resolve($locale, substr($redirect, strlen('/' . $locale . '/')));
        }

        if ('listing' !== $selected['kind']) {
            throw new NotFoundHttpException();
        }
        $items = [];
        $updated = new \DateTimeImmutable('@0');
        $base = rtrim($this->publicBaseUrl, '/');

        /** @var list<array<string,mixed>> $posts */
        $posts = $selected['items'];

        foreach ($posts as $post) {
            if (!\is_string($post['publishedAt'] ?? null)) {
                continue;
            }
            $published = $post['publishedAt'];
            $revision = \is_string($post['updatedAt'] ?? null) ? $post['updatedAt'] : $published;
            $updated = max($updated, new \DateTimeImmutable($revision), new \DateTimeImmutable($published));
            $items[] = ['id' => 'urn:uuid:' . $post['pageId'], 'url' => $base . $post['path'], 'title' => ContentContacts::omit((string) $post['title']), 'summary' => (string) $post['excerpt'], 'publishedAt' => $published, 'updatedAt' => $revision];
        }
        $path = (string) $selected['href'];

        return ['locale' => $locale, 'href' => $base . $path . '/feed.xml', 'category' => ['id' => $selected['id'], 'name' => $selected['name'], 'href' => $path, 'redirectPath' => $redirect], 'updatedAt' => $updated->format(DATE_ATOM), 'items' => $items];
    }

    private function goneContent(string $id): bool
    {
        $row = $this->content->row($id);

        // A disabled module hides its rows. Deletion detaches the content from every page.
        if (null === $row) {
            return !array_any($this->pages->all(), static fn (ManagedPage $page): bool => $page->contentId === $id);
        }

        return true === ($row['trashed'] ?? false);
    }

    /** @param array<string, array<string, string>> $paths
     * @return array<string, mixed> */
    private function listingBase(ManagedPage $listing, string $locale, array $paths): array
    {
        $path = $paths[$listing->id][$locale];

        return ['id' => $listing->id, 'kind' => 'listing', 'name' => ContentContacts::omit($listing->labels[$locale]), 'locale' => $locale, 'path' => $path, 'href' => '/' . $locale . '/' . $path, 'alternates' => $this->alternates($listing->id, $paths), 'breadcrumbs' => $this->breadcrumbs($listing, $locale, $paths, $this->routes->groups()), 'content' => null, 'items' => [], 'children' => [], 'total' => 0, 'page' => 1, 'pages' => 1, 'listing' => $listing->listing, 'tags' => [], 'tag' => null, 'seo' => null];
    }

    /** @param array<string, array<string, string>> $paths
     * @param array<string, mixed> $result
     * @param Projection           $projection
     * @param Selection|null       $selected
     *
     * @return array<string, mixed> */
    private function listing(ManagedPage $listing, string $locale, int $number, array $paths, array $projection, array $result, ?array $selected = null): array
    {
        $members = array_values(array_filter($selected['members'] ?? $this->topics->members($listing), fn (string $id): bool => isset($paths[$id][$locale]) && 'page' === $this->pages->get($id)?->kind));
        $contentIds = [];

        foreach ($members as $id) {
            $contentIds[$id] = $this->pages->get($id)->contentId ?? '';
        }
        // Public paths already enforce language/publication visibility. Sort only scalar metadata for the union
        // (sub-listings can exceed the 1,000 direct-member limit); project at most 20 selected cards below.
        $dates = $this->content->publicationDates(array_values($contentIds));
        $members = array_values(array_filter($members, static fn (string $id): bool => array_key_exists($contentIds[$id], $dates)));
        // Retain the existing undated Page fallback, using one instant for the entire sort.
        $undated = new \DateTimeImmutable();
        usort($members, static function (string $a, string $b) use ($contentIds, $dates, $undated): int {
            $order = ($dates[$contentIds[$b]] ?? $undated) <=> ($dates[$contentIds[$a]] ?? $undated);

            return 0 !== $order ? $order : strcmp($contentIds[$b], $contentIds[$a]);
        });
        $result['total'] = count($members);
        $result['page'] = $number;
        $result['pages'] = max(1, (int) ceil(count($members) / 20));

        if ($number > $result['pages']) {
            throw new NotFoundHttpException();
        }
        $result['tags'] = array_values(array_map(static fn (array $row): array => $row['tag'], $projection['listings'][$listing->id][$locale] ?? []));

        if (null !== $selected) {
            $tag = $selected['tag'];
            $alternates = $this->topics->alternates($projection, $listing->id, $tag['id']);
            $result['tag'] = [...$tag, 'alternates' => $alternates];
            $result['path'] = $paths[$listing->id][$locale] . '/tag/' . $tag['slug'];
            $result['href'] = $tag['href'];
            $indexable = $tag['count'] >= ListingTags::INDEXABLE_POSTS;
            $result['seo'] = ['indexable' => $indexable, 'canonicalPath' => $indexable ? $tag['href'] . ($number > 1 ? '?page=' . $number : '') : null, 'alternates' => $indexable ? $this->topics->alternates($projection, $listing->id, $tag['id'], ListingTags::INDEXABLE_POSTS) : []];
        }

        foreach (array_slice($members, ($number - 1) * 20, 20) as $id) {
            $post = $this->content->published($contentIds[$id], $locale, false);

            if (null === $post) {
                continue;
            }

            $tags = $projection['listings'][$listing->id][$locale] ?? [];
            $post['tags'] = array_map(static fn (array $tag): array => [...$tag, 'href' => ($tags[$tag['id']]['addressable'] ?? false) ? $tags[$tag['id']]['tag']['href'] : null], $projection['pages'][$locale][$id] ?? []);
            $result['items'][] = [...$post, 'pageId' => $id, 'slug' => $paths[$id][$locale], 'path' => '/' . $locale . '/' . $paths[$id][$locale]];
        }

        return $result;
    }

    /** Redirect mode names the first visible published descendant (the SSR layer answers with the redirect); overview mode is a paginated read model.
     * @param array<string, array<string, string>> $paths
     * @param array<string, NavigationEntry>       $groups
     *
     * @return array<string, mixed> */
    private function group(string $id, NavigationEntry $entry, string $locale, string $path, int $number, array $paths, array $groups): array
    {
        $address = $entry->address ?? throw new NotFoundHttpException();
        $ids = $this->routes->descendants($id, $locale, $paths, 'overview' === $address['mode'] && 'all_levels' === $address['depth']);

        if ([] === $ids) {
            throw new NotFoundHttpException();
        }
        $result = ['id' => $id, 'kind' => 'group', 'name' => ContentContacts::omit($entry->labels[$locale]), 'locale' => $locale, 'path' => $path, 'href' => '/' . $locale . '/' . $path, 'alternates' => $this->alternates($id, $paths), 'breadcrumbs' => $this->groupCrumbs($id, $locale, $paths, $groups), 'content' => null, 'items' => [], 'children' => [], 'total' => \count($ids), 'page' => $number, 'pages' => max(1, (int) ceil(\count($ids) / 20)), 'listing' => '', 'mode' => $address['mode'], 'depth' => $address['depth']];

        if ('redirect_first_child' === $address['mode']) {
            return [...$result, 'redirectTo' => '/' . $locale . '/' . $paths[$ids[0]][$locale], 'pages' => 1, 'total' => 1];
        }

        if ($number > $result['pages']) {
            throw new NotFoundHttpException();
        }

        $result['items'] = $this->cards(array_slice($ids, ($number - 1) * 20, 20), $locale, $paths, $groups);

        return $result;
    }

    /** The cards of child entries (a Group overview and the children of a Page). The field list is the public allowlist:
     * id, kind, title, teaser, path and the teaser image (public variants and alt only: the public media URLs, which carry the asset id, but no other asset field).
     *
     * @param list<string>                         $ids
     * @param array<string, array<string, string>> $paths
     * @param array<string, NavigationEntry>       $groups
     *
     * @return list<array{id: string, kind: string, title: string, teaser: string, path: string, teaserMedia: ?array<string, mixed>}> */
    private function cards(array $ids, string $locale, array $paths, array $groups): array
    {
        $cards = [];

        foreach ($ids as $itemId) {
            $page = $this->pages->get($itemId);
            $post = $page instanceof ManagedPage && 'page' === $page->kind ? $this->content->published($page->contentId ?? '', $locale, false) : null;
            $teaser = $post['excerpt'] ?? '';
            $media = $post['teaserMedia'] ?? null;
            $cards[] = ['id' => $itemId, 'kind' => $page->kind ?? 'group', 'title' => ContentContacts::omit($page->labels[$locale] ?? ($groups[$itemId]->labels[$locale] ?? '')), 'teaser' => \is_string($teaser) ? $teaser : '', 'path' => '/' . $locale . '/' . $paths[$itemId][$locale], 'teaserMedia' => \is_array($media) ? $media : null];
        }

        return $cards;
    }

    /** @param array<string, array<string, string>> $paths
     * @param array<string, NavigationEntry> $groups
     *
     * @return list<array{name: string, path: string}> */
    private function groupCrumbs(string $id, string $locale, array $paths, array $groups): array
    {
        $crumbs = [];

        foreach ($this->roots->roots() as $root) {
            foreach ($this->trees->breadcrumb($root->id, $id) as $ancestor) {
                $group = $groups[$ancestor->id] ?? null;

                if (null !== $group && isset($paths[$ancestor->id][$locale])) {
                    $crumbs[] = ['name' => ContentContacts::omit($group->labels[$locale]), 'path' => '/' . $locale . '/' . $paths[$ancestor->id][$locale]];
                }
            }
        }

        return $crumbs;
    }

    /** @param array<string, array<string, string>> $paths
     * @return list<array{locale: string, path: string}> */
    private function alternates(string $id, array $paths): array
    {
        $result = [];

        foreach ($paths[$id] ?? [] as $locale => $path) {
            if (!$this->languages->allows($locale)) {
                continue;
            }
            $result[] = ['locale' => $locale, 'path' => '/' . $locale . '/' . $path];
        }

        return $result;
    }

    /** @param array<string, array<string, string>> $paths
     * @param array<string, NavigationEntry> $groups
     *
     * @return list<array{name: string, path: string}> */
    private function breadcrumbs(ManagedPage $page, string $locale, array $paths, array $groups): array
    {
        $owners = [];

        foreach ($this->pages->all() as $row) {
            $owners[$row->ownerId] = $row;
        }

        foreach ($this->roots->roots() as $root) {
            foreach ($this->trees->nodes($root->id) as $node) {
                if ($node->id !== $page->ownerId) {
                    continue;
                }
                $crumbs = [];

                foreach ($this->trees->breadcrumb($root->id, $node->id) as $ancestor) {
                    $parent = $owners[$ancestor->id] ?? null;
                    $group = $groups[$ancestor->id] ?? null;

                    if ($parent instanceof ManagedPage && isset($paths[$parent->id][$locale])) {
                        $crumbs[] = ['name' => ContentContacts::omit($parent->labels[$locale]), 'path' => '/' . $locale . '/' . $paths[$parent->id][$locale]];
                    } elseif (null !== $group && isset($paths[$group->id][$locale], $group->labels[$locale])) {
                        $crumbs[] = ['name' => ContentContacts::omit($group->labels[$locale]), 'path' => '/' . $locale . '/' . $paths[$group->id][$locale]];
                    }
                }

                return $crumbs;
            }
        }

        return [];
    }
}
