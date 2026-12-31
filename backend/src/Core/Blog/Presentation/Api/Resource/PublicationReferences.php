<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Blog\Presentation\Api\PublicationCheckProvider;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/content/{id}/publication-check', uriVariables: ['id'], defaults: ['_action' => 'blog.read'], stateless: false, openapi: new Operation(summary: 'Unreleased image references of the working copy: teaser, text and blocks. Without locale, includes every draft or scheduled language (all translations for legacy content). One row per image, stable order, at most 200; truncated signals further references. States: releasable, alt_missing, not_ready, failed, missing. Asset is a MediaItem only with media.read for that file, otherwise null. releasableBy lists effective permission roles. No-store; 30 reads per minute per account (429); unknown content or language 404.', parameters: [new Parameter('id', 'path', schema: ['type' => 'string', 'format' => 'uuid']), new Parameter('locale', 'query', 'One working-copy language, including teaser.', schema: ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']])]), provider: PublicationCheckProvider::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class PublicationReferences
{
    /** @param list<array<string, mixed>> $references
     * @param list<string> $releasableBy */
    public function __construct(public array $references, public bool $truncated, public array $releasableBy, public int $limit = 200)
    {
    }
}
