<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Application\AccountActions;
use App\Core\CustomerAccount\Presentation\Api\CustomerMeState;
use App\Core\Customers\Application\Person\OwnProfileView;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * The signed-in person as they see themselves (plan 31, sections 6.1 and 25.6, R-31-70): the address and the language
 * always, the name only when the person entered it or staff shared it. `customer` is who buys: a company that is not shared
 * reads as a private customer. The address is read-only here (R-31-117).
 */
#[ApiResource(shortName: 'CustomerMe', operations: [
    new Get(
        uriTemplate: '/customer/me',
        defaults: ['_action' => AccountActions::ACCESS],
        stateless: false,
        cacheHeaders: ['no_store' => true],
        openapi: new Operation(
            responses: [
                '200' => new Response('`{id, email, firstName, lastName, locale, displayName, customer, emailChangePending, version}` with `customer` as `{kind, companyName, vatId, name}`. `emailChangePending` says that this customer has asked for a new address, from the request until it is confirmed, replaced or 48 hours old. It does not say that a link was sent. `version` is a number over the values of this answer that the customer sees (`email`, `firstName`, `lastName`, `locale`, and `kind`, `companyName` and `vatId` of `customer`), not a counter: send it back unchanged with a change.'),
                '401' => new Response('No valid customer session; a staff session does not count.'),
                '404' => new Response('The customer area is unavailable or off.'),
            ],
            summary: 'Returns the details of the signed-in customer.',
        ),
        provider: CustomerMeState::class,
        extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
    ),
    new Patch(
        uriTemplate: '/customer/me',
        defaults: ['_action' => AccountActions::UPDATE, '_fresh_password' => false],
        stateless: false,
        cacheHeaders: ['no_store' => true],
        openapi: new Operation(
            responses: [
                '200' => new Response('The details after the change; sessions stay valid.'),
                '400' => new Response('The body is not a JSON object.'),
                '401' => new Response('No valid customer session.'),
                '404' => new Response('The customer area is unavailable or off.'),
                '409' => new Response('`version_conflict` with `currentVersion`: what the customer sees has changed since `version` was read; reload before saving. A change by staff that the customer cannot see is no conflict.'),
                '413' => new Response('The body exceeds 4 KiB; nothing is read.'),
                '422' => new Response('Nothing stored. `invalid_request` for a member other than `firstName`, `lastName`, `locale`, `customer` and `version`, ' .
                    'also for `email`; `validation` with `violations` otherwise, `vat_format` on `vatId` for a VAT id in a wrong format.'),
                '429' => new Response('Write budget of the account exceeded, with `Retry-After`.'),
            ],
            summary: 'Changes the own name and language, and what the customer is.',
            description: 'Body: `version` as `GET /api/customer/me` gave it and at least one of `firstName`, `lastName` (at most 100 characters), `locale` and `customer` with any of `kind`, `companyName` (at most 100) and `vatId`. ' .
                'A private customer becomes a company once a company name is given; a company becomes private only with one person, which empties company name and VAT id, else 409 `state_conflict`. null or an empty text removes a value. The e-mail address changes only through `POST /api/customer/email`.',
            requestBody: new RequestBody(content: new \ArrayObject(self::CHANGES), required: true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerMeState::class,
        extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
    ),
])]
final readonly class CustomerMe
{
    private const array CHANGES_SCHEMA = ['schema' => ['type' => 'object', 'required' => ['version'], 'properties' => [
        'version'   => ['type' => 'integer', 'minimum' => 1, 'description' => 'The `version` of `GET /api/customer/me`: a number over what the customer sees, up to 2^52. The revision staff name matches nothing here.'],
        'firstName' => ['type' => ['string', 'null'], 'maxLength' => 100],
        'lastName'  => ['type' => ['string', 'null'], 'maxLength' => 100],
        'locale'    => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']],
        'customer'  => ['type' => 'object', 'additionalProperties' => false, 'properties' => [
            'kind'        => ['type' => 'string', 'enum' => ['person', 'company']],
            'companyName' => ['type' => ['string', 'null'], 'maxLength' => 100],
            'vatId'       => ['type' => ['string', 'null'], 'maxLength' => 20],
        ]],
    ]]];

    private const array CUSTOMER = ['type' => 'object', 'required' => ['kind', 'companyName', 'vatId', 'name'], 'properties' => [
        'kind'        => ['type' => 'string', 'enum' => ['person', 'company']],
        'companyName' => ['type' => ['string', 'null']],
        'vatId'       => ['type' => ['string', 'null']],
        'name'        => ['type' => 'string'],
    ]];

    /** The two JSON types the route takes, as for the staff's own details. */
    private const array CHANGES = ['application/merge-patch+json' => self::CHANGES_SCHEMA, 'application/json' => self::CHANGES_SCHEMA];

    /** @param array{kind: string, companyName: ?string, vatId: ?string, name: string} $customer */
    public function __construct(
        #[ApiProperty(description: 'The id of the customer account.')]
        public string $id,
        public string $email,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null']])]
        public ?string $firstName,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null']])]
        public ?string $lastName,
        public string $locale,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null']])]
        public ?string $displayName,
        #[ApiProperty(description: 'Who buys: the private customer or the company of this person.', openapiContext: self::CUSTOMER)]
        public array $customer,
        #[ApiProperty(description: 'True while a link for a new address is open. The new address itself is never shown here.')]
        public bool $emailChangePending,
        #[ApiProperty(description: 'The revision a change has to name.')]
        public int $version,
    ) {
    }

    public static function of(string $accountId, OwnProfileView $profile, bool $emailChangePending): self
    {
        return new self($accountId, $profile->email, $profile->firstName, $profile->lastName, $profile->locale, $profile->name(), [
            'kind'        => $profile->kind,
            'companyName' => $profile->companyName,
            'vatId'       => $profile->vatId,
            'name'        => $profile->customerName,
        ], $emailChangePending, $profile->version);
    }

    /** @return array<string, array<string, ?string>|bool|int|string|null> every member, also the empty ones */
    public function body(): array
    {
        return get_object_vars($this);
    }
}
