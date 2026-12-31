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
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Presentation\Api\Person\PersonContactState;

/** The contact details of a customer as staff see and change them (plan 31, 25.6). */
#[ApiResource(shortName: 'CustomerPersonContacts', operations: [
    new Get(
        uriTemplate: '/admin/customers/{id}/contacts',
        uriVariables: ['id'],
        defaults: ['_action' => 'customers.read'],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        openapi: new Operation(responses: ['200' => new Response('`{items, total, max, version}`.'), '404' => new Response('No such customer, or the modules are unavailable or off.')], summary: 'Lists the contact details.'),
        normalizationContext: ['skip_null_values' => false],
        provider: PersonContactState::class,
        extraProperties: self::PERSON_MODEL,
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/contacts',
        uriVariables: ['id'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 201,
        openapi: new Operation(responses: ['201' => new Response('`{id, version}`.'), '404' => new Response(self::MISSING), '409' => new Response(self::STALE), '422' => new Response('A refused value, an unknown member or `limit` above 100.')], summary: 'Adds a contact detail of the customer (`personId` null) or of one of its persons.', requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CREATE]]), required: true)),
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonContactState::class,
        extraProperties: self::PERSON_MODEL,
    ),
    new Patch(
        uriTemplate: '/admin/customers/{id}/contacts/{contactId}',
        uriVariables: ['id', 'contactId'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'contactId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(responses: ['200' => new Response('`{id, version}`.'), '404' => new Response(self::MISSING), '409' => new Response(self::STALE), '422' => new Response('A refused value or an unknown member.')], summary: 'Changes a contact detail; what is not sent stays, and whose it is never changes. A change hides it from the customer until it is shared.', requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CHANGE], 'application/merge-patch+json' => ['schema' => self::CHANGE]]), required: true)),
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonContactState::class,
        extraProperties: self::PERSON_MODEL,
    ),
    new Delete(
        uriTemplate: '/admin/customers/{id}/contacts/{contactId}',
        uriVariables: ['id', 'contactId'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'contactId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 204,
        openapi: new Operation(responses: ['204' => new Response('Removed.'), '404' => new Response(self::MISSING), '409' => new Response(self::STALE)], summary: 'Removes a contact detail.', requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true)),
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonContactState::class,
        extraProperties: self::PERSON_MODEL,
    ),
], output: CustomerContactBook::class)]
final class CustomerPersonContacts
{
    private const array PERSON_MODEL = CustomerPerson::PERSON_MODEL;

    private const string MISSING = 'No such customer, person or contact detail, a customer in the trash, or the modules are unavailable or off.';

    private const string STALE = '`version_conflict` with `currentVersion`.';

    private const array NUMBER = ['type' => 'integer', 'minimum' => 1];

    private const array VERSION = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => self::NUMBER]];

    private const array FIELDS = [
        'kind'  => ['type' => 'string', 'enum' => [PersonInput::ADDRESS, 'phone', 'mobile', 'fax']],
        'value' => ['type' => 'string', 'maxLength' => 254, 'description' => 'An e-mail address, or a number of at most 30 characters.'],
        'label' => ['type' => ['string', 'null'], 'maxLength' => 60],
    ];

    private const array CREATE = ['type' => 'object', 'required' => ['version', 'kind', 'value'], 'additionalProperties' => false, 'properties' => ['version' => self::NUMBER, 'personId' => ['type' => ['string', 'null'], 'format' => 'uuid']] + self::FIELDS];

    private const array CHANGE = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => self::NUMBER] + self::FIELDS];
}
