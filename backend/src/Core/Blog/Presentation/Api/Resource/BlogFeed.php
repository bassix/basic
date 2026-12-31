<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Blog\Presentation\Api\BlogProvider;

#[ApiResource(operations: [new Get(uriTemplate: '/blog/feed/{locale}', uriVariables: ['locale'], cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true], openapi: new Operation(summary: 'Public Atom entry data for the website renderer; up to twenty entries.', parameters: [new Parameter('category', 'query', 'Optional localized managed listing path; only its explicit published members are included.', schema: ['type' => 'string'])]), provider: BlogProvider::class)])]
final readonly class BlogFeed
{
    /** @param ?array<string, mixed> $category
     * @param list<array{id: string, url: string, title: string, summary: string, publishedAt: string, updatedAt: string}> $items */
    public function __construct(public string $locale, public string $href, public ?array $category, public string $updatedAt, public array $items)
    {
    }
}
