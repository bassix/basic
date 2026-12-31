<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

/** Public discovery and branding for the post collection channels. */
interface PostDiscovery
{
    public function siteName(): ?string;

    /** @return list<array{path: string, locale: string, alternates: list<array{locale: string, path: string}>}> */
    public function sitemap(): array;

    /** @return array{locale: string, href: string, redirectPath?: string, category: ?array<string, mixed>, updatedAt: string, items: list<array{id: string, url: string, title: string, summary: string, publishedAt: string, updatedAt: string}>} */
    public function feed(string $locale, ?string $listing = null): array;
}
