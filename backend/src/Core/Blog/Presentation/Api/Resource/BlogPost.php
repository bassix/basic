<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Blog\Presentation\Api\BlogProvider;

#[ApiResource(operations: [new Get(uriTemplate: '/blog/posts/{locale}/{slug}', uriVariables: ['locale', 'slug'], cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true], provider: BlogProvider::class)], normalizationContext: ['skip_null_values' => false])]
final readonly class BlogPost
{
    /**
     * @param array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string}|null $teaserMedia
     * @param list<string> $categoryIds
     * @param list<array{id: string, name: string, slug: string, href: ?string}> $tags
     * @param list<string> $tagIds
     * @param array<string, mixed> $seo
     * @param list<array<string, string>> $alternates */
    public function __construct(
        public string $id,
        public string $locale,
        public string $title,
        public string $slug,
        public string $excerpt,
        public string $kind,
        public ?string $publishedAt,
        public ?string $teaserMediaId,
        public array $categoryIds,
        public array $seo,
        public string $bodyHtml,
        public array $alternates,
        public ?array $teaserMedia,
        public array $tagIds = [],
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['type' => 'object', 'properties' => ['id' => ['type' => 'string'], 'name' => ['type' => 'string'], 'slug' => ['type' => 'string'], 'href' => ['type' => ['string', 'null']]], 'required' => ['id', 'name', 'slug', 'href']]])]
        public array $tags = [],
        public ?string $teaserCaption = null,
    ) {
    }
}
