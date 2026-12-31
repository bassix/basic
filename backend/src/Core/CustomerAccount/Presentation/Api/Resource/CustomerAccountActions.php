<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Presentation\Api\CustomerAccountAdminProcessor;
use App\Core\Customers\Application\Person\InvitedPerson;
use App\Core\Shared\Application\BulkRows;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * What staff do with the account of a person of a customer (plan 31, sections 6.3 and 25.6; R-31-44, R-31-49, R-31-57,
 * R-31-58, R-31-138): the path names both. The routes lie with the other admin customer routes and are served by the
 * customer area. The first invitation and the resend are separate routes with an action and a step-up of their own.
 */
#[ApiResource(shortName: 'CustomerAccountActions', operations: [
    new Post(
        uriTemplate: '/admin/customers/invitations',
        defaults: ['_action' => 'customers.invite', '_fresh_password' => true],
        stateless: false,
        status: 201,
        openapi: new Operation(
            responses: [
                '201' => new Response('The customer with an invited account; the mail is queued.', content: new \ArrayObject(['application/json' => ['schema' => self::DONE]])),
                '403' => new Response('Missing `customers.invite`, or `password_confirmation_required`.'),
                '404' => new Response('Customers or the customer area is off.'),
                '409' => new Response('`customer_pages_unavailable` until the website can open invitation links. `customer_exists` with `customerId`, also for a customer in the trash; `registration_closed` while customer accounts are off.'),
                '422' => new Response('`invalid_request` for another member, `validation` with one violation per field.'),
                '429' => new Response('The mail queue is full; nothing was created.'),
            ],
            summary: 'Creates a customer with its main person and invites that person to an account.',
            description: 'The link of the mail works once within 48 hours. What staff enter stays hidden from the person unless `share` is true; then the mail greets by name.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CREATE]]), required: true),
        ),
        input: false,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountAdminProcessor::class,
        extraProperties: self::AREA,
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/persons/{personId}/invite',
        uriVariables: ['id', 'personId'],
        defaults: ['_action' => 'customers.invite', '_fresh_password' => true],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'personId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('The person has an invited account; the mail is queued.', content: new \ArrayObject(['application/json' => ['schema' => self::DONE]])),
                '403' => new Response('Missing `customers.invite`, or `password_confirmation_required`.'),
                '404' => new Response('No such customer, a customer in the trash, no such person of this customer, or Customers or the customer area is off.'),
                '409' => new Response('`customer_pages_unavailable` until the website can open invitation links. `state_conflict` for a person with an account, `version_conflict` with `currentVersion`, `registration_closed` while customer accounts are off.'),
                '422' => new Response('`invalid_request` for another member, `validation` for `version` or `share`, or `required` on `email` for a person without an address.'),
                '429' => new Response('The mail queue is full; nothing changed.'),
            ],
            summary: 'Invites a person without an account.',
            description: 'With `share` true the person sees what staff entered, at the `version` staff looked at: the name and the contact details of the person, and kind, company name and VAT id of the customer. Without it they stay hidden.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::INVITE]]), required: true),
        ),
        input: false,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountAdminProcessor::class,
        extraProperties: self::AREA,
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/persons/{personId}/invite/resend',
        uriVariables: ['id', 'personId'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'personId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 202,
        openapi: new Operation(
            responses: [
                '202' => new Response('A new link is on its way; the older one is dead.', content: new \ArrayObject(['application/json' => ['schema' => self::DONE]])),
                '403' => new Response('Missing `customers.write`.'),
                '404' => new Response('No such customer, a customer in the trash, no such person of this customer, or Customers or the customer area is off.'),
                '409' => new Response('`customer_pages_unavailable` until the website can open invitation links. `state_conflict` unless the account is `invited`, `version_conflict` with `currentVersion`, `registration_closed` while customer accounts are off.'),
                '422' => new Response('`invalid_request` for another member, also for `share`; `validation` for `version`.'),
                '429' => new Response('The last invitation mail is less than 15 minutes old (violation `recent` on `mail`), or the mail queue is full; the older link stays valid. `Retry-After` says when.'),
            ],
            summary: 'Sends the invitation of a person again.',
            description: 'Shares nothing with the person.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true),
        ),
        input: false,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountAdminProcessor::class,
        extraProperties: self::AREA,
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/persons/{personId}/deactivate',
        uriVariables: ['id', 'personId'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'personId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('The account is deactivated; every session, remembered device and open link has ended.', content: new \ArrayObject(['application/json' => ['schema' => self::DONE]])),
                '403' => new Response('Missing `customers.write`.'),
                '404' => new Response('No such customer, a customer in the trash, no such person of this customer, or Customers or the customer area is off.'),
                '409' => new Response('`state_conflict` without an account or for a deactivated one, `version_conflict` with `currentVersion`.'),
                '422' => new Response('`invalid_request` for another member, `validation` for `version`.'),
            ],
            summary: 'Deactivates the account of a person.',
            description: 'The accounts of other persons of the customer go on.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true),
        ),
        input: false,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountAdminProcessor::class,
        extraProperties: self::AREA,
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/persons/{personId}/reactivate',
        uriVariables: ['id', 'personId'],
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'personId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('The account has the state back that it had before.', content: new \ArrayObject(['application/json' => ['schema' => self::DONE]])),
                '403' => new Response('Missing `customers.write`.'),
                '404' => new Response('No such customer, a customer in the trash, no such person of this customer, or Customers or the customer area is off.'),
                '409' => new Response('`state_conflict` unless the account is deactivated, `version_conflict` with `currentVersion`.'),
                '422' => new Response('`invalid_request` for another member, `validation` for `version` or `notify`.'),
                '429' => new Response('With `notify`: the last notice is less than 15 minutes old (violation `recent` on `mail`); nothing changed. `Retry-After` says when.'),
            ],
            summary: 'Reactivates the account of a person.',
            description: 'Sessions, devices and links that ended stay ended; somebody who had not accepted needs a new invitation. With `notify` somebody with an active account gets a mail; it is left out when the queue is full.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::REACTIVATE]]), required: true),
        ),
        input: false,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountAdminProcessor::class,
        extraProperties: self::AREA,
    ),
    new Post(
        uriTemplate: '/admin/customers/bulk/deactivate',
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: ['200' => new Response(self::RESULTS, content: new \ArrayObject(['application/json' => ['schema' => self::ROWS]]))],
            summary: 'Deactivates every account of up to 100 customers.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::BULK]]), required: true),
        ),
        input: false,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountAdminProcessor::class,
        extraProperties: self::AREA,
    ),
    new Post(
        uriTemplate: '/admin/customers/bulk/reactivate',
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: ['200' => new Response(self::RESULTS, content: new \ArrayObject(['application/json' => ['schema' => self::ROWS]]))],
            summary: 'Reactivates every account of up to 100 customers.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::BULK_REACTIVATE]]), required: true),
        ),
        input: false,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountAdminProcessor::class,
        extraProperties: self::AREA,
    ),
])]
final class CustomerAccountActions
{
    private const array AREA = [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]];

    private const string RESULTS = 'One result per requested customer, in request order: every account of the customer changes, or none does. `skipped`: there was nothing to do, with the code `no_account`, `trash`, `deactivated` or `not_deactivated`, or, with `notify`, somebody of the customer was told less than 15 minutes ago: `notified`, with the seconds left in `retryAfter`.';

    private const array NUMBER = ['type' => 'integer', 'minimum' => 1];

    private const array CHOICE = ['type' => 'boolean', 'default' => false];

    private const array NAME = ['type' => ['string', 'null'], 'maxLength' => 100];

    private const array DONE = ['type' => 'object', 'required' => ['id', 'version'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'version' => self::NUMBER]];

    private const array VERSION = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => self::NUMBER]];

    private const array INVITE = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => self::NUMBER, 'share' => self::CHOICE]];

    private const array REACTIVATE = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => self::NUMBER, 'notify' => self::CHOICE]];

    private const array MAIN_PERSON = ['type' => 'object', 'required' => [InvitedPerson::ADDRESS], 'additionalProperties' => false, 'properties' => [
        InvitedPerson::ADDRESS => ['type' => 'string', 'maxLength' => 254],
        'firstName'            => self::NAME,
        'lastName'             => self::NAME,
        'locale'               => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']],
    ]];

    private const array INITIAL_CONTACTS = ['type' => 'array', 'maxItems' => 5, 'description' => 'Contact details of the new customer: the company\'s for a company, else the person\'s.', 'items' => ['type' => 'object', 'required' => ['kind', 'value'], 'additionalProperties' => false, 'properties' => [
        'kind'  => ['type' => 'string', 'enum' => [InvitedPerson::ADDRESS, 'phone', 'mobile', 'fax']],
        'value' => ['type' => 'string', 'maxLength' => 254],
        'label' => ['type' => ['string', 'null'], 'maxLength' => 60],
    ]]];

    private const array CREATE = ['type' => 'object', 'required' => ['mainPerson'], 'additionalProperties' => false, 'properties' => [
        'kind'        => ['type' => 'string', 'enum' => ['person', 'company'], 'default' => 'person'],
        'companyName' => ['type' => ['string', 'null'], 'maxLength' => 100, 'description' => 'Required for a company, refused for a private customer.'],
        'vatId'       => ['type' => ['string', 'null'], 'maxLength' => 20],
        'mainPerson'  => self::MAIN_PERSON,
        'contacts'    => self::INITIAL_CONTACTS,
        'share'       => self::CHOICE,
    ]];

    private const array ITEMS = ['type' => 'array', 'minItems' => 1, 'maxItems' => BulkRows::LIMIT, 'items' => ['type' => 'object', 'required' => ['id', 'version'], 'additionalProperties' => false, 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'version' => self::NUMBER]]];

    private const array BULK = ['type' => 'object', 'required' => ['items'], 'additionalProperties' => false, 'properties' => ['items' => self::ITEMS]];

    private const array BULK_REACTIVATE = ['type' => 'object', 'required' => ['items'], 'additionalProperties' => false, 'properties' => ['items' => self::ITEMS, 'notify' => self::CHOICE]];

    private const array ROWS = ['type' => 'object', 'required' => ['results'], 'properties' => ['results' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id', 'status'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'status' => ['type' => 'string', 'enum' => ['ok', 'skipped', 'failed']], 'code' => ['type' => 'string'], 'retryAfter' => ['type' => 'integer', 'minimum' => 1]]]]]];
}
