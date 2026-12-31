<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Blog\Presentation\Api\BlogProvider;

#[ApiResource(operations: [
    new Get(uriTemplate: '/blog/categories/{locale}/{path}', uriVariables: ['locale', 'path'], requirements: ['path' => '.+'], cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true], provider: BlogProvider::class),
    new Get(uriTemplate: '/blog/tags/{locale}/{path}', uriVariables: ['locale', 'path'], requirements: ['path' => '[^/]+'], cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true], output: BlogTag::class, provider: BlogProvider::class),
])]
final readonly class BlogTerm
{
    /** @param list<array{id: string, name: string, href: string}> $breadcrumbs
     * @param list<array{locale: string, path: string}> $alternates */
    public function __construct(
        public string $id,
        #[ApiProperty(openapiContext: ['deprecated' => true, 'description' => 'Legacy tag term field; removed in v4.0.0 for tags. Category contracts remain unchanged.'])]
        public string $kind,
        #[ApiProperty(openapiContext: ['deprecated' => true, 'description' => 'Legacy tag term field; removed in v4.0.0 for tags. Category contracts remain unchanged.'])]
        public string $locale,
        public string $name,
        public string $slug,
        #[ApiProperty(openapiContext: ['deprecated' => true, 'description' => 'Legacy tag term field; removed in v4.0.0 for tags. Category contracts remain unchanged.'])]
        public string $path,
        public string $href,
        #[ApiProperty(openapiContext: ['deprecated' => true, 'description' => 'Legacy tag term field; removed in v4.0.0 for tags. Category contracts remain unchanged.'])]
        public array $breadcrumbs,
        #[ApiProperty(openapiContext: ['deprecated' => true, 'description' => 'Legacy tag term field; removed in v4.0.0 for tags. Category contracts remain unchanged.'])]
        public array $alternates,
        #[ApiProperty(openapiContext: ['deprecated' => true, 'description' => 'Legacy tag term field; removed in v4.0.0 for tags. Category contracts remain unchanged.'])]
        public ?string $redirectPath,
    ) {
    }
}
