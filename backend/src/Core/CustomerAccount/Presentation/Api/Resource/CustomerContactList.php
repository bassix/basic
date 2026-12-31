<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Application\AccountActions;
use App\Core\CustomerAccount\Presentation\Api\CustomerContactState;
use App\Core\Customers\Application\Person\InvitedPerson;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** The contact details as the signed-in person sees them: their own and the customer's (plan 31, 25.6); hidden ones do not exist here. */
#[ApiResource(shortName: 'CustomerContactList', operations: [
    new Get(
        uriTemplate: '/customer/contacts',
        defaults: ['_action' => AccountActions::ACCESS],
        stateless: false,
        cacheHeaders: ['no_store' => true],
        openapi: new Operation(
            responses: [
                '200' => new Response('`{items, total, max, version}`, each item `{id, of, kind, value, label}` with `of` `person` or `customer`, oldest first.'),
                '401' => new Response('No valid customer session; a staff session does not count.'),
                '404' => new Response('The customer area is unavailable or off.'),
            ],
            summary: 'Lists the contact details.',
        ),
        normalizationContext: ['skip_null_values' => false],
        provider: CustomerContactState::class,
        extraProperties: self::AREA,
    ),
    new Post(
        uriTemplate: '/customer/contacts',
        defaults: ['_action' => AccountActions::UPDATE, '_fresh_password' => false],
        stateless: false,
        status: 201,
        openapi: new Operation(
            responses: [
                '201' => new Response('`{id, version}`.'),
                '401' => new Response(self::SIGNED_OUT), '404' => new Response(self::MISSING), '409' => new Response(self::STALE), '429' => new Response(self::SPENT),
                '422' => new Response('A refused value, an unknown member or `limit` above 20.'),
            ],
            summary: 'Adds a contact detail of the person or of the customer.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CREATE]]), required: true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerContactState::class,
        extraProperties: self::AREA,
    ),
    new Patch(
        uriTemplate: '/customer/contacts/{id}',
        uriVariables: ['id'],
        defaults: ['_action' => AccountActions::UPDATE, '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('`{id, version}`.'),
                '401' => new Response(self::SIGNED_OUT), '404' => new Response(self::MISSING), '409' => new Response(self::STALE), '429' => new Response(self::SPENT),
                '422' => new Response('A refused value or an unknown member.'),
            ],
            summary: 'Changes a contact detail; what is not sent stays.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CHANGE], 'application/merge-patch+json' => ['schema' => self::CHANGE]]), required: true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerContactState::class,
        extraProperties: self::AREA,
    ),
    new Delete(
        uriTemplate: '/customer/contacts/{id}',
        uriVariables: ['id'],
        defaults: ['_action' => AccountActions::UPDATE, '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 204,
        openapi: new Operation(
            responses: [
                '204' => new Response('Removed.'),
                '401' => new Response(self::SIGNED_OUT), '404' => new Response(self::MISSING), '409' => new Response(self::STALE), '429' => new Response(self::SPENT),
            ],
            summary: 'Removes a contact detail.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerContactState::class,
        extraProperties: self::AREA,
    ),
])]
final readonly class CustomerContactList
{
    private const array AREA = [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]];

    private const string SIGNED_OUT = 'No valid customer session, also one that ended while the write was on its way: nothing is written.';

    private const string MISSING = 'No such contact detail of this person or customer, a hidden one, or the customer area is unavailable or off.';

    private const string STALE = '`version_conflict` with `currentVersion`: what the person sees has changed, reload before saving.';

    private const string SPENT = 'Write budget of the account exceeded, with `Retry-After`.';

    private const array NUMBER = ['type' => 'integer', 'minimum' => 1];

    private const array VERSION = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => self::NUMBER]];

    private const array FIELDS = [
        'kind'  => ['type' => 'string', 'enum' => [InvitedPerson::ADDRESS, 'phone', 'mobile', 'fax']],
        'value' => ['type' => 'string', 'maxLength' => 254, 'description' => 'An e-mail address, or a number of at most 30 characters.'],
        'label' => ['type' => ['string', 'null'], 'maxLength' => 60],
    ];

    private const array CREATE = ['type' => 'object', 'required' => ['version', 'of', 'kind', 'value'], 'additionalProperties' => false, 'properties' => ['version' => self::NUMBER, 'of' => ['type' => 'string', 'enum' => ['person', 'customer']]] + self::FIELDS];

    private const array CHANGE = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => self::NUMBER] + self::FIELDS];

    /** @param list<array<string, ?string>> $items */
    public function __construct(
        #[ApiProperty(description: 'Oldest first.', openapiContext: ['type' => 'array', 'items' => ['type' => 'object']])]
        public array $items,
        public int $total,
        #[ApiProperty(description: 'How many contact details the customer may keep.')]
        public int $max,
        #[ApiProperty(description: 'Stands for what the person sees; a write has to name it.')]
        public int $version,
    ) {
    }
}
