<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Media\Presentation\Api\MediaRefProvider;

/** Public positive-list view of one released image (R-35-30): released WebP variants and the alt text, nothing else. */
#[ApiResource(operations: [new Get(
    uriTemplate: '/media/by-key/{key}',
    uriVariables: ['key'],
    requirements: ['key' => '[a-z0-9][a-z0-9_-]{0,99}'],
    cacheHeaders: ['public' => true, 'no_cache' => true, 'etag' => true],
    openapi: new Operation(summary: 'A released image by its declared key; an empty variants list for a declared key without a released image; 404 for an unknown or undeclared key.', parameters: [new Parameter('locale', 'query', schema: ['type' => 'string', 'default' => 'en'])]),
    provider: MediaRefProvider::class,
)])]
final readonly class MediaRef
{
    /** @param list<array{url: string, width: int, height: int, mime: string}> $variants */
    public function __construct(
        #[ApiProperty(required: true)]
        public string $key,
        #[ApiProperty(required: true, openapiContext: ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['url', 'width', 'height', 'mime'], 'properties' => ['url' => ['type' => 'string'], 'width' => ['type' => 'integer'], 'height' => ['type' => 'integer'], 'mime' => ['type' => 'string']]]])]
        public array $variants,
        #[ApiProperty(description: 'Alt text in the requested language; empty when none is stored.', required: true)]
        public string $alt,
    ) {
    }
}
