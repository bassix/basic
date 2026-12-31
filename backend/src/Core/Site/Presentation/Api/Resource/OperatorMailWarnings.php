<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use App\Core\Site\Presentation\Api\OperatorMailWarningsProvider;

#[ApiResource(operations: [new Get(
    uriTemplate: '/admin/operator/mail-warnings',
    defaults: ['_action' => 'operator.read'],
    stateless: false,
    openapi: new Operation(summary: 'Lists operator fields with missing recipients or reserved domains, including .test.'),
    provider: OperatorMailWarningsProvider::class,
)])]
final readonly class OperatorMailWarnings
{
    /** @param list<string> $fields */
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['type' => 'array', 'items' => ['type' => 'string']])]
        public array $fields,
    ) {
    }
}
