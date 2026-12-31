<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/**
 * Opt in to already-public routes declared in the build-out's sitemap registry.
 *
 * @phpstan-type SitemapRoute array{route: string, locale: string, slug?: string}
 */
interface SitemapEntries
{
    /** @return iterable<array{route: string, locale: string, slug?: string, alternates: list<SitemapRoute>}> */
    public function entries(): iterable;
}
