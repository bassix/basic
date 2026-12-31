<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource\Person;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Customers\Presentation\Api\Person\PersonMentionsState;

/** Where a company names one of its contact persons, and every text that is not in the file of that person (#3050, #3060). */
#[ApiResource(shortName: 'ContactPersonMentions', operations: [
    new Get(
        uriTemplate: '/admin/customer-records/{id}/persons/{personId}/mentions',
        uriVariables: ['id', 'personId'],
        // The answer is made of texts that staff typed, and it is there to change them.
        defaults: ['_action' => 'customers.write'],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'personId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        openapi: new Operation(responses: ['200' => new Response('`{items, free, leftOut, version}`; no item where nothing names the person.'), '403' => new Response('Missing `customers.write`.'), '404' => new Response('No such customer, a person of another customer, or the module is off.')], summary: 'Lists where the records of a company name this person, and the texts that are not in the export of the person.'),
        normalizationContext: ['skip_null_values' => false],
        provider: PersonMentionsState::class,
    ),
])]
final readonly class ContactPersonMentions
{
    private const array ITEM = ['type' => 'object', 'properties' => [
        'place'   => ['type' => 'string', 'enum' => ['address', 'contactDetail', 'person', 'company']],
        'id'      => ['type' => ['string', 'null'], 'format' => 'uuid', 'description' => 'The address, the contact detail or the person whose function it is; null for the company itself.'],
        'field'   => ['type' => 'string', 'enum' => ['recipient', 'company', 'street', 'line2', 'postalCode', 'city', 'region', 'country', 'phone', 'value', 'label', 'function', 'companyName']],
        'value'   => ['type' => 'string'],
        'cleared' => ['type' => 'boolean', 'description' => 'Whether it goes with the removal of the person: their name as recipient of an address. Everything else is a text that staff change themselves.'],
    ]];

    private const array FREE = ['type' => 'object', 'properties' => [
        'place'  => ['type' => 'string', 'description' => 'As in `items`, or `registration` for the name typed at a registration with the address of the person. A module can add its own.'],
        'id'     => ['type' => ['string', 'null'], 'format' => 'uuid', 'description' => 'As in `items`.'],
        'value'  => ['type' => 'string', 'description' => 'The whole entry in one line.'],
        'shared' => ['type' => 'boolean', 'description' => 'Whether it may also hold data of somebody else of the company. A help for the eye; nothing is decided by it.'],
    ]];

    /**
     * @param list<array{place: string, id: ?string, field: string, value: string, cleared: bool}> $items
     * @param list<array{place: string, id: ?string, value: string, shared: bool}>                 $free
     * @param ?array{before: string, records: int}                                                 $leftOut
     */
    public function __construct(
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => self::ITEM])]
        public array $items,
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => self::FREE, 'description' => 'What staff typed and the export of the person does not hold: their function and the labels of their contact details, the name, the addresses and the contact details of the company, and what names the person at a colleague, and the name typed at a registration with the address of the person. First what names the person. Entries from before staff entered or corrected the e-mail address of the person are not in it, as in the export (R-31-132).'])]
        public array $free,
        #[ApiProperty(openapiContext: ['type' => ['object', 'null'], 'description' => 'What `free` leaves out for its age; null for nothing. `items` holds all of it.', 'properties' => ['before' => ['type' => 'string', 'format' => 'date-time'], 'records' => ['type' => 'integer']]])]
        public ?array $leftOut,
        #[ApiProperty(description: 'The version of the customer the places were read at.')]
        public int $version,
    ) {
    }
}
