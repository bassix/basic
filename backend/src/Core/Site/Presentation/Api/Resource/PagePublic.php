<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Site\Presentation\Api\PagesState;

#[ApiResource(operations: [new Get(uriTemplate: '/pages/{locale}/{path}', uriVariables: ['locale', 'path'], requirements: ['locale' => 'en|de|pl|fr|es|nl|it', 'path' => '.+'], cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true, 'no_cache' => true], openapi: new Operation(summary: 'Resolve a Page, Group, listing or listing/tag/slug view.', description: 'Listings expose local published tag counts. Tag views contain filtered items, the selected tag and its language alternates, and SEO data (indexable from three posts). Historical page and tag addresses return redirectTo to the current public address in one hop (the website answers 301). Formerly public content in the trash or permanently deleted returns 410 with no-store. Draft-only and withdrawn content remains 404. Stored Page and Group addresses take precedence. Unknown, empty or invalid tag views and out-of-range pages return 404.', parameters: [new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999, 'default' => 1])]), provider: PagesState::class)], normalizationContext: ['skip_null_values' => false])]
final readonly class PagePublic
{
    private const array TAG_SCHEMA = ['type' => 'object', 'properties' => ['id' => ['type' => 'string'], 'name' => ['type' => 'string'], 'slug' => ['type' => 'string'], 'count' => ['type' => 'integer', 'minimum' => 1], 'href' => ['type' => 'string']], 'required' => ['id', 'name', 'slug', 'count', 'href']];
    private const array ALTERNATES_SCHEMA = ['type' => 'array', 'items' => ['type' => 'object', 'properties' => ['locale' => ['type' => 'string'], 'path' => ['type' => 'string']], 'required' => ['locale', 'path']]];

    /** @param list<array<string, string>> $alternates
     * @param list<array<string, string>> $breadcrumbs
     * @param array<string, mixed>|null $content
     * @param list<array<string, mixed>> $items
     * @param list<array<string, mixed>> $children
     * @param list<array{id: string, name: string, slug: string, count: int, href: string}> $tags
     * @param array<string, mixed>|null $tag
     * @param array<string, mixed>|null $seo */
    public function __construct(
        public string $id,
        public string $kind,
        public string $name,
        public string $locale,
        public string $path,
        public string $href,
        public array $alternates,
        public array $breadcrumbs,
        public ?array $content,
        public array $items,
        public array $children,
        public int $total,
        public int $page,
        public int $pages,
        public string $listing,
        public ?string $redirectTo = null,
        public ?string $mode = null,
        public ?string $depth = null,
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => self::TAG_SCHEMA])]
        public array $tags = [],
        #[ApiProperty(openapiContext: ['type' => ['object', 'null'], 'properties' => self::TAG_SCHEMA['properties'] + ['alternates' => self::ALTERNATES_SCHEMA], 'required' => ['id', 'name', 'slug', 'count', 'href', 'alternates']])]
        public ?array $tag = null,
        #[ApiProperty(openapiContext: ['type' => ['object', 'null'], 'properties' => ['indexable' => ['type' => 'boolean'], 'canonicalPath' => ['type' => ['string', 'null']], 'alternates' => self::ALTERNATES_SCHEMA], 'required' => ['indexable', 'canonicalPath', 'alternates']])]
        public ?array $seo = null,
    ) {
    }
}
