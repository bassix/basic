<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Site\Presentation\Api\ContentSummaryState;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/content-summary', defaults: ['_action' => 'blog.read'], stateless: false, openapi: new Operation(responses: ['200' => new Response('The numbers.'), '401' => new Response('Not signed in; no data.'), '403' => new Response('Needs blog.read; no data.')], summary: 'Dashboard numbers: publication states and not-placed pages in one read, and the five newest changes. Trash is excluded from every count and recent item. Same cap as the content list.'), provider: ContentSummaryState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class ContentSummary
{
    /**
     * @param array<string, int>         $pages  published, draft, scheduled, expired, notPlaced
     * @param array<string, int>         $posts  published, draft, scheduled, expired, notPlaced
     * @param list<array<string, mixed>> $recent
     */
    public function __construct(
        #[ApiProperty(openapiContext: ['type' => 'object', 'required' => ['published', 'draft', 'scheduled', 'expired', 'notPlaced'], 'properties' => ['published' => ['type' => 'integer'], 'draft' => ['type' => 'integer'], 'scheduled' => ['type' => 'integer'], 'expired' => ['type' => 'integer'], 'notPlaced' => ['type' => 'integer']]])]
        public array $pages,
        #[ApiProperty(openapiContext: ['type' => 'object', 'required' => ['published', 'draft', 'scheduled', 'expired', 'notPlaced'], 'properties' => ['published' => ['type' => 'integer'], 'draft' => ['type' => 'integer'], 'scheduled' => ['type' => 'integer'], 'expired' => ['type' => 'integer'], 'notPlaced' => ['type' => 'integer']]])]
        public array $posts,
        public bool $truncated,
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id', 'kind', 'title', 'publicationState', 'changedAt'], 'properties' => ['id' => ['type' => 'string'], 'kind' => ['type' => 'string'], 'title' => ['type' => 'string'], 'publicationState' => ['type' => 'string'], 'changedAt' => ['type' => 'string', 'nullable' => true], 'visibleFrom' => ['type' => 'string', 'format' => 'date-time', 'nullable' => true], 'visibleUntil' => ['type' => 'string', 'format' => 'date-time', 'nullable' => true]]]])]
        public array $recent,
    ) {
    }
}
