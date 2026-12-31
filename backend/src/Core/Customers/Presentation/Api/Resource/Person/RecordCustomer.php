<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource\Person;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Customers\Presentation\Api\Person\CustomerRecordsState;

/**
 * The customer with the e-mail address of a subscriber, a contact request or a comment. It is a question of its own, so
 * the answers of those areas stay as they are for every viewer (R-31-80).
 */
#[ApiResource(shortName: 'CustomerPersonForRecord', operations: [
    new Get(
        uriTemplate: '/admin/customers/for-record/{kind}/{id}',
        uriVariables: ['kind', 'id'],
        defaults: ['_action' => 'customers.read'],
        requirements: ['kind' => '[a-z]{1,32}', 'id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        openapi: new Operation(responses: ['200' => new Response('`customer`: `{id, label}`; the member is absent when there is nothing to show this viewer.'), '404' => new Response('The modules are unavailable or off.')], summary: 'Names the customer with the address of a record.'),
        normalizationContext: ['skip_null_values' => true],
        provider: CustomerRecordsState::class,
        extraProperties: CustomerPerson::PERSON_MODEL,
    ),
])]
final readonly class RecordCustomer
{
    /** @param array{id: string, label: string}|null $customer */
    public function __construct(
        #[ApiProperty(openapiContext: ['type' => 'object', 'required' => ['id', 'label'], 'properties' => ['id' => ['type' => 'string'], 'label' => ['type' => 'string']]])]
        public ?array $customer = null,
    ) {
    }
}
