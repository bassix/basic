<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;

/** Output of GET /api/admin/content/{id}: one Content list item plus the route revision. */
final readonly class ContentItem
{
    /** @param list<array{locale: string, title: string, slug: string}> $languages
     * @param list<array<string, mixed>> $placements
     * @param list<array<string, mixed>> $appearsIn
     * @param list<array{id:string,labels:array<string,string>|null,published:bool,selected:bool}>|null $blogListings
     * @param list<string> $mismatches */
    public function __construct(
        public string $id,
        public string $kind,
        public string $status,
        public string $publicationState,
        public ?string $publishedAt,
        public ?string $changedAt,
        public ?string $visibleFrom,
        public ?string $visibleUntil,
        public array $languages,
        public string $title,
        public array $placements,
        public array $appearsIn,
        public array $mismatches,
        public string $routesRevision,
        #[ApiProperty(description: 'The planned time of a language passed more than five minutes ago and nothing published it (#3055).')]
        public bool $overdue = false,
        public bool $trashed = false,
        #[ApiProperty(openapiContext: ['type' => ['array', 'null'], 'items' => [
            'type'       => 'object',
            'required'   => ['id', 'labels', 'published', 'selected'],
            'properties' => [
                'id'        => ['type' => 'string'],
                'labels'    => ['type' => ['object', 'null'], 'additionalProperties' => ['type' => 'string']],
                'published' => ['type' => 'boolean'],
                'selected'  => ['type' => 'boolean'],
            ],
        ]])]
        public ?array $blogListings = null,
    ) {
    }
}
