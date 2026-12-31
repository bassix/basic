<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource\Person;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Customers\Presentation\Api\Person\CompanyPeopleState;

/** Contact persons share the revision of their customer. */
#[ApiResource(shortName: 'CompanyPeople', operations: [
    new Get(
        uriTemplate: '/admin/customer-records/{id}/persons',
        uriVariables: ['id'],
        defaults: ['_action' => 'customers.read'],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        openapi: new Operation(responses: ['200' => new Response('`{items, total, max, version}`.'), '404' => new Response('No such customer.')], summary: 'Lists contact persons with the main contact first.'),
        normalizationContext: ['skip_null_values' => false],
        provider: CompanyPeopleState::class,
    ),
    new Post(
        uriTemplate: '/admin/customer-records/{id}/persons',
        uriVariables: ['id'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 201,
        openapi: new Operation(responses: ['201' => new Response('`{id, version, person}`.'), '404' => new Response(self::MISSING), '409' => new Response(self::STALE), '422' => new Response('A refused value, an unknown member or `limit` above 50.')], summary: 'Adds a contact person to a company.', requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CHANGE]]), required: true)),
        normalizationContext: ['skip_null_values' => false],
        output: CompanyPersonResult::class,
        read: false,
        deserialize: false,
        validate: false,
        processor: CompanyPeopleState::class,
    ),
    new Patch(
        uriTemplate: '/admin/customer-records/{id}/persons/{personId}',
        uriVariables: ['id', 'personId'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'personId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(responses: ['200' => new Response('`{id, version, person}`.'), '404' => new Response(self::MISSING), '409' => new Response(self::STALE), '422' => new Response('A refused value or an unknown member.')], summary: 'Changes the supplied fields of one contact person.', requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CHANGE], 'application/merge-patch+json' => ['schema' => self::CHANGE]]), required: true)),
        normalizationContext: ['skip_null_values' => false],
        output: CompanyPersonResult::class,
        read: false,
        deserialize: false,
        validate: false,
        processor: CompanyPeopleState::class,
    ),
    new Post(
        uriTemplate: '/admin/customer-records/{id}/persons/{personId}/main',
        uriVariables: ['id', 'personId'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'personId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(responses: ['200' => new Response('`{id, version, person}`.'), '404' => new Response(self::MISSING), '409' => new Response(self::STALE), '422' => new Response('A refused value or an unknown member.')], summary: 'Makes this person the main contact.', requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true)),
        normalizationContext: ['skip_null_values' => false],
        output: CompanyPersonResult::class,
        read: false,
        deserialize: false,
        validate: false,
        processor: CompanyPeopleState::class,
    ),
])]
final readonly class CompanyPeople
{
    public const array ITEM = ['type' => 'object', 'properties' => CustomerPerson::MAIN_PERSON['properties'] + [
        'main'    => ['type' => 'boolean'],
        'actions' => ['type' => 'array', 'items' => ['type' => 'string', 'enum' => ['edit', 'main', 'delete']]],
    ]];

    private const string MISSING = 'No such customer or contact person.';
    private const string STALE = 'Version conflict or invalid transition.';
    private const array VERSION = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => ['type' => 'integer', 'minimum' => 1]]];
    private const array CHANGE = ['properties' => self::VERSION['properties'] + CustomerPerson::SOMEBODY['properties']] + self::VERSION;

    /** @param list<array<string,mixed>> $items */
    public function __construct(
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => self::ITEM])]
        public array $items,
        public int $total,
        public int $max,
        public int $version,
    ) {
    }
}
