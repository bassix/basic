<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource\Person;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Customers\Presentation\Api\Person\PersonExportState;

/** The data export of a customer of the person model for staff (plan 31, 6.3 and 13); the own one is CustomerDataExport. */
#[ApiResource(shortName: 'CustomerExport', operations: [
    new Get(
        uriTemplate: '/admin/customers/{id}/export',
        uriVariables: ['id'],
        defaults: ['_action' => 'customers.read'],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        openapi: new Operation(
            responses: [
                '200' => new Response('JSON attachment `customer.json` with `no-store` and `nosniff`: everything kept about the customer, with who entered it and whether it was shared. Also for a customer without an account, in the trash, and with Customers or the customer area off.'),
                '400' => new Response('No `version` or no `scope`, or a value that is none. No file, and no export is spent.'),
                '401' => new Response('No valid staff session.'),
                '403' => new Response('Missing `customers.read`.'),
                '404' => new Response('No such customer.'),
                '409' => new Response('`version_conflict` with `currentVersion`: the customer has changed since the version in `version`, or the file is not the one that `scope` names. No file, and no export is spent.'),
                '429' => new Response('Five exports an hour for the acting staff account, with `Retry-After`.'),
                '503' => new Response('The store of the export window is unavailable.'),
            ],
            summary: 'Downloads the data of a customer; five an hour for each staff account.',
            parameters: [new Parameter('version', 'query', self::SEEN, required: true, schema: ['type' => 'integer', 'minimum' => 1]), new Parameter('scope', 'query', self::SCOPE, required: true, schema: ['type' => 'string', 'enum' => ['company', 'person']])],
        ),
        output: false,
        provider: PersonExportState::class,
        extraProperties: CustomerPerson::PERSON_MODEL,
    ),
    new Get(
        uriTemplate: '/admin/customer-records/{id}/persons/{personId}/export',
        uriVariables: ['id', 'personId'],
        defaults: ['_action' => 'customers.read'],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'personId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        openapi: new Operation(
            responses: [
                '200' => new Response('JSON attachment `contact-person.json` with `no-store` and `nosniff`: name, language, e-mail addresses and telephone numbers of this person, the sign-in with its devices and mails, registrations and the own comments. Text that the person wrote is in the file; text that staff or somebody else typed about the person or the company is not, and `GET .../mentions` lists it. For the person of a private customer it is the file of the customer. Also with Customers or the customer area off.'),
                '400' => new Response('No `version` or no `scope`, or a value that is none. No file, and no export is spent.'),
                '401' => new Response('No valid staff session.'),
                '403' => new Response('Missing `customers.read`.'),
                '404' => new Response('No such customer, or a person of another customer.'),
                '409' => new Response('`version_conflict` with `currentVersion`: the customer has changed since the version in `version`, or the file is not the one that `scope` names. No file, and no export is spent.'),
                '429' => new Response('Five exports an hour for the acting staff account, together with those of customers, with `Retry-After`.'),
                '503' => new Response('The store of the export window is unavailable.'),
            ],
            summary: 'Downloads the data of one contact person of a company.',
            parameters: [new Parameter('version', 'query', self::SEEN, required: true, schema: ['type' => 'integer', 'minimum' => 1]), new Parameter('scope', 'query', self::SCOPE, required: true, schema: ['type' => 'string', 'enum' => ['contact_person', 'person']])],
        ),
        output: false,
        provider: PersonExportState::class,
    ),
])]
final class CustomerExport
{
    private const string SCOPE = 'What staff confirmed: `company` for a company with all its persons, `person` for a private customer, `contact_person` for one person of a company. A customer of another kind gives no file.';

    private const string SEEN = 'The version of the customer that staff have on the screen. With another one there is no file.';
}
