<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource\Person;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Customers\Presentation\Api\Person\CustomerRecordsState;

/** What else holds the e-mail addresses of a customer (plan 31, section 12). */
#[ApiResource(shortName: 'CustomerPersonRelated', operations: [
    new Get(
        uriTemplate: '/admin/customers/{id}/related',
        uriVariables: ['id'],
        defaults: ['_action' => 'customers.read'],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        openapi: new Operation(responses: ['200' => new Response('`items`: one group `{address, member, items}` for each address of a person or e-mail contact detail that holds something. An entry `{kind, count, view}` stands for each area that holds the address and that the viewer may read, and `customer` when more than one customer has it; `count` 100 means more than 99.'), '404' => new Response('No such customer, one in the trash, or the modules are unavailable or off.')], summary: 'Lists what else holds the addresses of a customer.'),
        provider: CustomerRecordsState::class,
        extraProperties: CustomerPerson::PERSON_MODEL,
    ),
])]
final readonly class CustomerRelated
{
    /** @param list<array{address: string, member: string, items: list<array{kind: string, count: int, view: string}>}> $items */
    public function __construct(
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['address', 'member', 'items'], 'properties' => [
            'address' => ['type' => 'string'],
            'member'  => ['type' => 'string', 'format' => 'uuid'],
            'items'   => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['kind', 'count', 'view'], 'properties' => ['kind' => ['type' => 'string'], 'count' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 100], 'view' => ['type' => 'string']]]],
        ]]])]
        public array $items = [],
    ) {
    }
}
