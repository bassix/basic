<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Blog\Presentation\Api\BlogProvider;

#[ApiResource(operations: [new Get(uriTemplate: '/blog/sitemap', cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true], provider: BlogProvider::class)])]
final readonly class BlogSitemap
{
    /** @param list<array{path: string, locale: string, alternates: list<array{locale: string, path: string}>}> $items */
    public function __construct(public array $items)
    {
    }
}
