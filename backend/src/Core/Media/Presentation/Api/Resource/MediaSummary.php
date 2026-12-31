<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Media\Presentation\Api\MediaSummaryState;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/media-summary', defaults: ['_action' => 'media.read'], stateless: false, openapi: new Operation(responses: ['200' => new Response('The numbers.'), '401' => new Response('Not signed in; no data.'), '403' => new Response('Needs media.read; no data.')], summary: 'Dashboard numbers: asset count, trash count, original bytes, assets not released and the newest uploads. Aggregates only, no file paths.', parameters: [new Parameter('recent', 'query', 'Number of recent uploads; zero returns aggregate counts only.', schema: ['type' => 'integer', 'enum' => [0, 5], 'default' => 5])]), provider: MediaSummaryState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class MediaSummary
{
    /** @param list<array{id: string, filename: ?string, uploadedAt: ?string}> $recent */
    public function __construct(public int $count, public int $bytes, public int $notReleased, public array $recent, public int $trashed = 0)
    {
    }
}
