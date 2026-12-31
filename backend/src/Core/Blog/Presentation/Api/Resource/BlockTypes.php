<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use App\Core\Blog\Presentation\Api\BlockTypesProvider;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/block-types', defaults: ['_action' => 'blog.read'], stateless: false, openapi: new Operation(summary: 'The block catalog (R-32-03): every registered type with its schema version and the typed fields (name, kind, translated, required, max, options, items) the editor generates its forms from. Read-only; core types have a plain name, build-out types the prefix x-.'), provider: BlockTypesProvider::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class BlockTypes
{
    /** @param list<array{name: string, version: int, project: bool, fields: list<array<string, mixed>>}> $types */
    public function __construct(public array $types)
    {
    }
}
