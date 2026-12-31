<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource\Person;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Customers\Presentation\Api\Person\PersonAddressState;

/** The address book of a customer as staff see and change it (plan 31, 6.3). */
#[ApiResource(shortName: 'CustomerPersonAddresses', operations: [
    new Get(
        uriTemplate: '/admin/customers/{id}/addresses',
        uriVariables: ['id'],
        defaults: ['_action' => 'customers.read'],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        openapi: new Operation(responses: ['200' => new Response('The addresses the viewer may see, both defaults and the version.')], summary: 'Lists the address book.'),
        normalizationContext: ['skip_null_values' => false],
        provider: PersonAddressState::class,
        extraProperties: self::PERSON_MODEL,
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/addresses',
        uriVariables: ['id'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 201,
        openapi: new Operation(responses: ['201' => new Response('`{id, version}`.'), '404' => new Response('No such customer or address, a customer in the trash, or the modules are unavailable or off.'), '409' => new Response('`version_conflict` with `currentVersion`.'), '422' => new Response('A refused value, an unknown member or `too_many` above 50.')], summary: 'Adds an address; the first one becomes both defaults.', requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CREATE]]), required: true)),
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonAddressState::class,
        extraProperties: self::PERSON_MODEL,
    ),
    new Patch(
        uriTemplate: '/admin/customers/{id}/addresses/{addressId}',
        uriVariables: ['id', 'addressId'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'addressId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(responses: ['200' => new Response('`{id, version}`.'), '404' => new Response('No such customer or address, a customer in the trash, or the modules are unavailable or off.'), '409' => new Response('`version_conflict` with `currentVersion`.'), '422' => new Response('A refused value or an unknown member.')], summary: 'Changes an address; what is not sent stays.', requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CHANGE], 'application/merge-patch+json' => ['schema' => self::CHANGE]]), required: true)),
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonAddressState::class,
        extraProperties: self::PERSON_MODEL,
    ),
    new Delete(
        uriTemplate: '/admin/customers/{id}/addresses/{addressId}',
        uriVariables: ['id', 'addressId'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'addressId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 204,
        openapi: new Operation(responses: ['204' => new Response('Removed.'), '404' => new Response('No such customer or address, a customer in the trash, or the modules are unavailable or off.'), '409' => new Response('`version_conflict` with `currentVersion`.')], summary: 'Removes an address; its default roles move to the oldest address the customer sees, only without one to the oldest of all.', requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true)),
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonAddressState::class,
        extraProperties: self::PERSON_MODEL,
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/addresses/{addressId}/default',
        uriVariables: ['id', 'addressId'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'addressId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(responses: ['200' => new Response('`{id, version}`.'), '404' => new Response('No such customer or address, a customer in the trash, or the modules are unavailable or off.'), '409' => new Response('`version_conflict` with `currentVersion`.'), '422' => new Response('`for` is empty, unknown or repeated.')], summary: 'Makes an address the default for billing, shipping or both.', requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::DEFAULTS]]), required: true)),
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonAddressState::class,
        extraProperties: self::PERSON_MODEL,
    ),
], output: CustomerAddressBook::class)]
final class CustomerPersonAddresses
{
    private const array PERSON_MODEL = CustomerPerson::PERSON_MODEL;

    private const array VERSION = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => ['type' => 'integer', 'minimum' => 1]]];

    private const array DEFAULTS = ['type' => 'object', 'required' => ['version', 'for'], 'additionalProperties' => false, 'properties' => [
        'version' => ['type' => 'integer', 'minimum' => 1],
        'for'     => ['type' => 'array', 'minItems' => 1, 'uniqueItems' => true, 'items' => ['type' => 'string', 'enum' => ['billing', 'shipping']]],
    ]];

    private const array POSTAL = [
        'firstName'  => ['type' => ['string', 'null'], 'maxLength' => 100],
        'lastName'   => ['type' => 'string', 'maxLength' => 100],
        'company'    => ['type' => ['string', 'null'], 'maxLength' => 100],
        'street'     => ['type' => 'string', 'maxLength' => 100],
        'line2'      => ['type' => ['string', 'null'], 'maxLength' => 100],
        'postalCode' => ['type' => 'string', 'maxLength' => 20, 'description' => 'Checked by the format of the country where it is fixed.'],
        'city'       => ['type' => 'string', 'maxLength' => 100],
        'region'     => ['type' => ['string', 'null'], 'maxLength' => 100],
        'country'    => ['type' => 'string', 'minLength' => 2, 'maxLength' => 2, 'description' => 'ISO 3166-1 alpha-2.'],
        'phone'      => ['type' => ['string', 'null'], 'maxLength' => 30],
    ];

    private const array CREATE = ['type' => 'object', 'required' => ['version', 'lastName', 'street', 'city', 'country'], 'additionalProperties' => false, 'properties' => ['version' => ['type' => 'integer', 'minimum' => 1]] + self::POSTAL];

    private const array CHANGE = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => ['type' => 'integer', 'minimum' => 1]] + self::POSTAL];
}
