<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Media\Presentation\Api\MediaFileRefProvider;

/** Public positive-list view of one released document (R-35-30): the download address, the title, the type and the size, nothing else. */
#[ApiResource(operations: [new Get(
    uriTemplate: '/media/files/by-key/{key}',
    uriVariables: ['key'],
    requirements: ['key' => '[a-z0-9][a-z0-9_-]{0,99}'],
    cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true],
    openapi: new Operation(summary: 'A released document by its declared key; an empty answer (url and title empty, bytes 0) for a declared key without a released document; 404 for an unknown or undeclared key.', parameters: [new Parameter('locale', 'query', schema: ['type' => 'string', 'default' => 'en'])]),
    provider: MediaFileRefProvider::class,
)])]
final readonly class MediaFileRef
{
    public function __construct(
        #[ApiProperty(required: true)]
        public string $key,
        #[ApiProperty(description: 'Download address (attachment); changes with the bytes; empty for a declared key without a released document.', required: true)]
        public string $url,
        #[ApiProperty(description: 'Title in the requested language, else the first stored one; empty when none is stored.', required: true)]
        public string $title,
        #[ApiProperty(description: 'Detected content type: application/pdf, application/gzip or application/zip.', required: true)]
        public string $mime,
        #[ApiProperty(required: true)]
        public int $bytes,
    ) {
    }
}
