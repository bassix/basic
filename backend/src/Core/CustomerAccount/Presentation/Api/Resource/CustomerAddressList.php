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
use App\Core\CustomerAccount\Presentation\Api\CustomerAddressState;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** The signed-in customer's own address book (plan 31, 6.1 and 8.3); hidden addresses do not exist here. */
#[ApiResource(shortName: 'CustomerAddressList', operations: [
    new Get(
        uriTemplate: '/customer/addresses',
        defaults: ['_action' => AccountActions::ACCESS],
        stateless: false,
        cacheHeaders: ['no_store' => true],
        openapi: new Operation(
            responses: [
                '200' => new Response('`{items, total, max, version}`: the addresses the customer may see, oldest first, both defaults and the version a write has to name.'),
                '401' => new Response('No valid customer session; a staff session does not count.'),
                '404' => new Response('The customer area is unavailable or off.'),
            ],
            summary: 'Lists the own address book.',
        ),
        normalizationContext: ['skip_null_values' => false],
        provider: CustomerAddressState::class,
        extraProperties: self::AREA,
    ),
    new Post(
        uriTemplate: '/customer/addresses',
        defaults: ['_action' => AccountActions::UPDATE, '_fresh_password' => false],
        stateless: false,
        status: 201,
        openapi: new Operation(
            responses: [
                '201' => new Response('`{id, version}`.'),
                '401' => new Response(self::SIGNED_OUT), '404' => new Response(self::MISSING), '409' => new Response(self::STALE), '429' => new Response(self::SPENT),
                '422' => new Response('A refused value, an unknown member or `too_many` above 50.'),
            ],
            summary: 'Adds an address; it takes each default in which the customer sees none.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CREATE]]), required: true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAddressState::class,
        extraProperties: self::AREA,
    ),
    new Patch(
        uriTemplate: '/customer/addresses/{id}',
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
            summary: 'Changes an address; what is not sent stays.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CHANGE], 'application/merge-patch+json' => ['schema' => self::CHANGE]]), required: true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAddressState::class,
        extraProperties: self::AREA,
    ),
    new Delete(
        uriTemplate: '/customer/addresses/{id}',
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
            summary: 'Removes an address; its default roles move to the oldest address the customer sees, only without one to the oldest of all.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAddressState::class,
        extraProperties: self::AREA,
    ),
    new Post(
        uriTemplate: CustomerAddressState::DEFAULT,
        uriVariables: ['id'],
        defaults: ['_action' => AccountActions::UPDATE, '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('`{id, version}`.'),
                '401' => new Response(self::SIGNED_OUT), '404' => new Response(self::MISSING), '409' => new Response(self::STALE), '429' => new Response(self::SPENT),
                '422' => new Response('`for` is empty, unknown or repeated.'),
            ],
            summary: 'Makes an address the default for billing, shipping or both.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::DEFAULTS]]), required: true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAddressState::class,
        extraProperties: self::AREA,
    ),
])]
final readonly class CustomerAddressList
{
    private const array AREA = [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]];

    private const string SIGNED_OUT = 'No valid customer session, also one that ended while the write was on its way: nothing is written.';

    private const string MISSING = 'No such address of this customer, a hidden one, or the customer area is unavailable or off.';

    private const string STALE = '`version_conflict` with `currentVersion`: what the customer sees has changed, reload before saving.';

    private const string SPENT = 'Write budget of the account exceeded, with `Retry-After`.';

    private const array VERSION = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => self::NUMBER]];

    private const array NUMBER = ['type' => 'integer', 'minimum' => 1];

    private const array DEFAULTS = ['type' => 'object', 'required' => ['version', 'for'], 'additionalProperties' => false, 'properties' => [
        'version' => self::NUMBER,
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

    private const array CREATE = ['type' => 'object', 'required' => ['version', 'lastName', 'street', 'city', 'country'], 'additionalProperties' => false, 'properties' => ['version' => self::NUMBER] + self::POSTAL];

    private const array CHANGE = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => self::NUMBER] + self::POSTAL];

    /** @param list<array<string, bool|string|null>> $items */
    public function __construct(
        #[ApiProperty(description: 'Oldest first.', openapiContext: ['type' => 'array', 'items' => ['type' => 'object']])]
        public array $items,
        public int $total,
        #[ApiProperty(description: 'How many addresses the customer may keep.')]
        public int $max,
        #[ApiProperty(description: 'Stands for what the customer sees; a write has to name it.')]
        public int $version,
    ) {
    }
}
