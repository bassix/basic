<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;

/** Public tag counts alongside the deprecated term contract. */
final readonly class BlogTag
{
    /** @param list<array{id: string, name: string, href: string}> $breadcrumbs
     * @param list<array{locale: string, path: string}> $alternates */
    public function __construct(
        public string $id,
        public string $name,
        public string $slug,
        public int $count,
        public string $href,
        #[ApiProperty(openapiContext: ['deprecated' => true, 'description' => 'Legacy term kind; removed in v4.0.0.'])]
        public string $kind,
        #[ApiProperty(openapiContext: ['deprecated' => true, 'description' => 'Legacy term locale; removed in v4.0.0.'])]
        public string $locale,
        #[ApiProperty(openapiContext: ['deprecated' => true, 'description' => 'The tag slug in this language (as before); removed in v4.0.0. Use slug.'])]
        public string $path,
        #[ApiProperty(openapiContext: ['deprecated' => true, 'description' => 'Legacy term breadcrumbs; removed in v4.0.0.'])]
        public array $breadcrumbs,
        #[ApiProperty(openapiContext: ['deprecated' => true, 'description' => 'Legacy translated term addresses; removed in v4.0.0.'])]
        public array $alternates,
        #[ApiProperty(openapiContext: ['deprecated' => true, 'description' => 'Alias target address; removed in v4.0.0.'])]
        public ?string $redirectPath,
    ) {
    }
}
