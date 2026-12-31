<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Blog\Presentation\Api\BlogProvider;

#[ApiResource(operations: [new Get(uriTemplate: '/blog/posts', cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true], openapi: new Operation(summary: 'Published posts in one language, newest first; ten per page.', parameters: [
    new Parameter('locale', 'query', schema: ['type' => 'string', 'default' => 'en', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']]),
    new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 100000, 'default' => 1]),
    new Parameter('category', 'query', 'Category UUID or localized full path; descendants included.', schema: ['type' => 'string']),
    new Parameter('tag', 'query', 'Tag UUID or localized slug.', schema: ['type' => 'string']),
]), provider: BlogProvider::class)])]
final readonly class BlogPage
{
    /** @param list<array<string, mixed>> $items */
    public function __construct(public array $items, public int $total, public int $page, public int $pages)
    {
    }
}
