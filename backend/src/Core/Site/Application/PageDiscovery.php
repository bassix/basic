<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Public discovery consumes the same Page identity and routes as menus and resolution. */
interface PageDiscovery
{
    /** @return array<string, array<string, string>> tag id -> locale -> first listing href */
    public function tagPaths(): array;

    /** @param list<array<string, mixed>> $posts
     * @return list<array<string, mixed>> */
    public function tagPosts(array $posts, string $locale): array;

    /** @return list<array{path: string, locale: string, alternates: list<array{locale: string, path: string}>}> */
    public function sitemap(): array;

    /** @return array{locale: string, href: string, category: ?array<string, mixed>, updatedAt: string, items: list<array{id: string, url: string, title: string, summary: string, publishedAt: string, updatedAt: string}>} */
    public function feed(string $locale, ?string $listing = null): array;
}
