<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Domain\ManagedPage;

/** One batched assignment read, shared by counts, filtering, alternates and post links.
 * @phpstan-type Tag array{id: string, name: string, slug: string, count: int, href: string}
 * @phpstan-type Selection array{tag: Tag, members: list<string>, addressable: bool}
 * @phpstan-type PostTags array<string, array<string, list<array{id: string, name: string, slug: string, href: ?string}>>>
 * @phpstan-type Projection array{pages: PostTags, listings: array<string, array<string, array<string, Selection>>>, posts: PostTags}
 */
final readonly class ListingTags
{
    public const int INDEXABLE_POSTS = 3;

    public function __construct(private PageStore $pages, private PageRoutes $routes, private PageContent $content, private SiteLanguages $languages)
    {
    }

    /** @return list<string> */
    public function members(ManagedPage $listing): array
    {
        $members = $listing->members;

        if ($listing->includeSubListings) {
            foreach ($this->routes->subListings($listing->id) as $id) {
                $members = [...$members, ...($this->pages->get($id)->members ?? [])];
            }
        }

        return array_values(array_unique($members));
    }

    /** @param array<string, array<string, string>> $paths
     * @param list<string> $extraContentIds public legacy blog results without a Page placement
     *
     * @return Projection
     */
    public function project(array $paths, array $extraContentIds = [], ?ManagedPage $listing = null): array
    {
        $pages = [];
        $ids = $extraContentIds;

        foreach ($this->pages->all() as $page) {
            $pages[$page->id] = $page;

            // The sitemap reads the union; other requests read only their selected contents.
            if (!$listing instanceof ManagedPage && [] === $extraContentIds && 'page' === $page->kind && isset($paths[$page->id]) && null !== $page->contentId) {
                $ids[] = $page->contentId;
            }
        }

        if ($listing instanceof ManagedPage) {
            foreach ($this->members($listing) as $id) {
                if (isset($paths[$id]) && null !== ($pages[$id]->contentId ?? null)) {
                    $ids[] = $pages[$id]->contentId;
                }
            }
        }
        $addresses = [];

        foreach ($paths as $locales) {
            foreach ($locales as $locale => $path) {
                $addresses['/' . $locale . '/' . $path] = true;
            }
        }
        $assignments = $this->content->tags(array_values(array_unique($ids)));
        $listings = $links = $pageLinks = [];

        foreach ($pages as $listing) {
            if ('listing' !== $listing->kind) {
                continue;
            }
            $members = $this->members($listing);

            foreach ($paths[$listing->id] ?? [] as $locale => $path) {
                if (!$this->languages->allows($locale)) {
                    continue;
                }
                $selected = [];

                foreach ($members as $id) {
                    $contentId = $pages[$id]->contentId ?? '';

                    if (!isset($paths[$id][$locale])) {
                        continue;
                    }
                    // Stable PageStore order chooses the first listing for an article's topics.
                    $links[$locale][$contentId] ??= '/' . $locale . '/' . $path . '/tag/';
                    $pageLinks[$locale][$id] ??= '/' . $locale . '/' . $path . '/tag/';

                    foreach ($assignments[$locale][$contentId] ?? [] as $tag) {
                        $href = '/' . $locale . '/' . $path . '/tag/' . $tag['slug'];
                        $selected[$tag['id']] ??= ['tag' => [...$tag, 'count' => 0, 'href' => $href], 'members' => [], 'addressable' => !isset($addresses[$href])];
                        $selected[$tag['id']]['members'][] = $id;
                        ++$selected[$tag['id']]['tag']['count'];
                    }
                }
                uasort($selected, static fn (array $a, array $b): int => [-$a['tag']['count'], $a['tag']['name'], $a['tag']['id']] <=> [-$b['tag']['count'], $b['tag']['name'], $b['tag']['id']]);
                $listings[$listing->id][$locale] = $selected;
            }
        }
        $posts = [];

        foreach ($assignments as $locale => $contents) {
            foreach ($contents as $id => $tags) {
                $posts[$locale][$id] = array_map(static fn (array $tag): array => [...$tag, 'href' => isset($links[$locale][$id]) ? $links[$locale][$id] . $tag['slug'] : null], $tags);
            }
        }

        $pageTags = [];

        foreach ($pages as $page) {
            foreach ($paths[$page->id] ?? [] as $locale => $path) {
                $pageTags[$locale][$page->id] = array_map(static fn (array $tag): array => [...$tag, 'href' => isset($pageLinks[$locale][$page->id]) ? $pageLinks[$locale][$page->id] . $tag['slug'] : null], $assignments[$locale][$page->contentId ?? ''] ?? []);
            }
        }

        return ['listings' => $listings, 'posts' => $posts, 'pages' => $pageTags];
    }

    /** @param Projection $projection
     * @return list<array{locale: string, path: string}>
     */
    public function alternates(array $projection, string $listingId, string $tagId, int $minimumCount = 1): array
    {
        $alternates = [];

        foreach ($projection['listings'][$listingId] ?? [] as $locale => $tags) {
            if (isset($tags[$tagId]) && $tags[$tagId]['addressable'] && $tags[$tagId]['tag']['count'] >= $minimumCount) {
                $alternates[] = ['locale' => $locale, 'path' => $tags[$tagId]['tag']['href']];
            }
        }

        return $alternates;
    }
}
