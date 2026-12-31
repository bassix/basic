<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Blog\Presentation\Api\BlogProvider;

#[ApiResource(operations: [
    new Get(uriTemplate: '/blog/tags', cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true], openapi: new Operation(summary: 'Translated flat tags with published post counts.', parameters: [new Parameter('locale', 'query', schema: ['type' => 'string', 'default' => 'en'])]), provider: BlogProvider::class),
    new Get(uriTemplate: '/blog/categories', cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true], openapi: new Operation(summary: 'Translated categories with counts of published posts in this language.', parameters: [new Parameter('locale', 'query', schema: ['type' => 'string', 'default' => 'en'])]), provider: BlogProvider::class),
    new Get(uriTemplate: '/blog/terms/{taxonomy}', uriVariables: ['taxonomy'], requirements: ['taxonomy' => 'category|tag'], cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true], openapi: new Operation(summary: 'Translated categories with counts of published posts in this language.', parameters: [new Parameter('locale', 'query', schema: ['type' => 'string', 'default' => 'en'])]), provider: BlogProvider::class),
])]
final readonly class BlogCategories
{
    /** @param list<array<string, mixed>> $items */
    public function __construct(
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['type' => 'object', 'properties' => [
            'id'        => ['type' => 'string'],
            'name'      => ['type' => 'string'],
            'slug'      => ['type' => 'string'],
            'count'     => ['type' => 'integer'],
            'href'      => ['type' => 'string', 'description' => 'Tags: first nonempty addressable listing tag view, or /{locale}/blog/tag/{slug}.'],
            'kind'      => ['type' => 'string', 'deprecated' => true, 'description' => 'Legacy tag field; removed in v4.0.0 for tags.'],
            'locale'    => ['type' => 'string', 'deprecated' => true, 'description' => 'Legacy tag field; removed in v4.0.0 for tags.'],
            'path'      => ['type' => 'string', 'deprecated' => true, 'description' => 'Legacy tag field; removed in v4.0.0 for tags.'],
            'parentId'  => ['type' => ['string', 'null'], 'deprecated' => true, 'description' => 'Legacy tag field; removed in v4.0.0 for tags.'],
            'sortOrder' => ['type' => 'integer', 'deprecated' => true, 'description' => 'Legacy tag field; removed in v4.0.0 for tags.'],
            'depth'     => ['type' => 'integer', 'deprecated' => true, 'description' => 'Legacy tag field; removed in v4.0.0 for tags.'],
        ], 'required' => ['id', 'kind', 'locale', 'name', 'slug', 'path', 'parentId', 'sortOrder', 'depth', 'count']]])]
        public array $items,
    ) {
    }
}
