<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Shared\Presentation\Api\PaletteProvider;

#[ApiResource(operations: [new Get(
    uriTemplate: '/admin/search/{scope}',
    uriVariables: ['scope'],
    defaults: ['_action' => 'admin.access'],
    stateless: false,
    openapi: new Operation(summary: 'Up to five permitted admin destinations in one active module.', parameters: [
        new Parameter('scope', 'path', required: true, schema: ['type' => 'string']),
        new Parameter('q', 'query', required: true, schema: ['type' => 'string', 'minLength' => 1, 'maxLength' => 100]),
    ]),
    provider: PaletteProvider::class,
)])]
final readonly class PaletteResults
{
    /** @param list<array{title:string,meta:string,kind:string,route:string}> $items */
    public function __construct(public array $items)
    {
    }
}
