<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource\Person;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Customers\Application\Person\AddressInput;
use App\Core\Customers\Application\Person\LegacyCustomer;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Application\Person\PersonRecord;
use App\Core\Customers\Presentation\Api\Person\PersonProcessor;
use App\Core\Customers\Presentation\Api\Person\PersonProvider;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * A customer as staff see them, with the main person (plan 31, 6.3 and 25.6). The paths are those of today's customer
 * administration; these operations exist only while the customer area is available, today's only while it is not
 * (R-31-106). `model` tells the admin which of the two answers it holds.
 */
#[ApiResource(shortName: 'CustomerPerson', operations: [
    new Post(
        uriTemplate: '/admin/customer-records/{id}/number',
        defaults: ['_action' => 'customers.write', '_fresh_password' => true],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 204,
        openapi: new Operation(
            summary: 'Correct the customer number and retire the previous one.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => [
                'type'       => 'object', 'additionalProperties' => false, 'required' => ['version', 'customerNumber'],
                'properties' => ['version' => ['type' => 'integer', 'minimum' => 1], 'customerNumber' => ['type' => 'string', 'pattern' => '^[a-zA-Z0-9-]{1,20}$']],
            ]]]), required: true),
        ),
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonProcessor::class,
    ),
    new Post(
        uriTemplate: '/admin/customers',
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        stateless: false,
        status: 201,
        openapi: new Operation(
            responses: ['201' => new Response('The new customer without an account.')],
            summary: 'Creates a customer without an account.',
            description: 'A private customer needs `mainPerson` with a last name or an e-mail address; a company needs `companyName` and can come without a person. A company name or a VAT id without `kind` makes a company. An address that another person holds, also one of a customer in the trash, is 409 `customer_exists` with the member `customerId`; an address of a staff account is no conflict.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CREATE]]), required: true),
        ),
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions', 'customerNumber', 'personCount']],
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonProcessor::class,
        extraProperties: self::PERSON_MODEL + [Availability::CONTEXT => ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions']]],
    ),
    new Patch(
        uriTemplate: '/admin/customers/{id}',
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        openapi: new Operation(
            responses: ['200' => new Response('The customer after the change; a change without a difference keeps the version.')],
            summary: 'Changes a customer.',
            description: '`version` plus at least one field; an absent field stays, null clears a name or the VAT id. `mainPerson` at a company without a person adds one. A company becomes private only with exactly one person, otherwise 409 `state_conflict`; company name and VAT id are emptied then. `email` of a person whose account was accepted once is 422 with the violation `has_account`, also when the value is unchanged; while the account is `invited` a new address ends the invitation sent so far.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::CHANGE], 'application/merge-patch+json' => ['schema' => self::CHANGE]]), required: true),
        ),
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions', 'customerNumber', 'personCount']],
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonProcessor::class,
        extraProperties: self::PERSON_MODEL + [Availability::CONTEXT => ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions']]],
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/trash',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true)),
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions', 'customerNumber', 'personCount']],
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonProcessor::class,
        extraProperties: self::PERSON_MODEL + [Availability::CONTEXT => ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions']]],
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/restore',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true)),
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions', 'customerNumber', 'personCount']],
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonProcessor::class,
        extraProperties: self::PERSON_MODEL + [Availability::CONTEXT => ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions']]],
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/share',
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('The customer; without something hidden among the chosen data nothing changed.'),
                '404' => new Response('No such customer, one in the trash, or a person or an address of another customer.'),
                '409' => new Response('`version_conflict`: the customer changed since the dialog was shown.'),
                '422' => new Response('A missing or unknown member, or nothing chosen.'),
            ],
            summary: 'Shows staff-entered data to the account holder.',
            description: 'The names of persons, kind, company name and VAT id of the customer, and addresses, at the `revision` the dialog showed. A later staff edit hides the edited item again, and a new e-mail address hides all.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::SHARE]]), required: true),
        ),
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions', 'customerNumber', 'personCount']],
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonProcessor::class,
        extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
    ),
    new Delete(
        uriTemplate: '/admin/customers/{id}',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        openapi: new Operation(
            responses: ['204' => new Response('The customer, its persons with their accounts, the contact details and the address book are erased.')],
            description: 'Only a customer in the trash; otherwise 409 `state_conflict`.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonProcessor::class,
        extraProperties: self::PERSON_MODEL + [Availability::CONTEXT => ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions']]],
    ),
    new Delete(
        uriTemplate: '/admin/customers/{id}/persons/{personId}',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        requirements: ['id' => '[0-9a-fA-F-]{36}', 'personId' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        openapi: new Operation(
            responses: [
                '204' => new Response('The person, their account and their contact details are erased, the name on their comments is replaced. The company stays.'),
                '404' => new Response('No such customer, one in the trash, or a person of another customer.'),
                '409' => new Response('`version_conflict`, or `state_conflict` for the person of a private customer, who goes only with the customer.'),
            ],
            summary: 'Erases one person of a company for good.',
            description: 'An address with this person as recipient keeps no name; without a company of its own it gets the name of the company. Texts that name the person stay as they are; `GET /api/admin/customer-records/{id}/persons/{personId}/mentions` lists them.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonProcessor::class,
        extraProperties: self::PERSON_MODEL + [Availability::CONTEXT => ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions']]],
    ),
    new Get(
        uriTemplate: '/admin/customers/{id}',
        defaults: ['_action' => 'customers.read'],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions', 'customerNumber', 'personCount']],
        provider: PersonProvider::class,
        extraProperties: self::PERSON_MODEL + [Availability::CONTEXT => ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions']]],
    ),
])]
final readonly class CustomerPerson
{
    public const array PERSON_MODEL = [Availability::PREFIX => '/admin/customer-records', Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]];

    public const array SOMEBODY = ['type' => 'object', 'additionalProperties' => false, 'properties' => [
        PersonInput::ADDRESS => ['type' => ['string', 'null'], 'maxLength' => 254, 'description' => 'May be left out or emptied for a person without an account who has a last name.'],
        'firstName'          => ['type' => ['string', 'null'], 'maxLength' => PersonInput::NAME_MAX],
        'function'           => ['type' => ['string', 'null'], 'maxLength' => PersonInput::NAME_MAX],
        'lastName'           => ['type' => ['string', 'null'], 'maxLength' => PersonInput::NAME_MAX],
        'locale'             => ['type' => 'string', 'enum' => PersonInput::LOCALES],
    ]];

    public const array MAIN_PERSON = ['type' => ['object', 'null'], 'properties' => [
        'id'                 => ['type' => 'string', 'format' => 'uuid'],
        PersonInput::ADDRESS => ['type' => ['string', 'null']],
        'firstName'          => ['type' => ['string', 'null']],
        'function'           => ['type' => ['string', 'null'], 'maxLength' => PersonInput::NAME_MAX],
        'lastName'           => ['type' => ['string', 'null']],
        'locale'             => ['type' => 'string', 'enum' => PersonInput::LOCALES],
        'profileSource'      => ['type' => 'string', 'enum' => ['customer', 'staff']],
        'sharedAt'           => ['type' => ['string', 'null'], 'format' => 'date-time'],
        'verifiedAt'         => ['type' => ['string', 'null'], 'format' => 'date-time'],
        'account'            => ['type' => ['string', 'null'], 'enum' => ['invited', 'active', 'deactivated', 'unknown', null], 'description' => 'The state of the customer account; null only for a person without one. `unknown` is an account in a state this version does not know.'],
        'lastLoginAt'        => ['type' => ['string', 'null'], 'format' => 'date-time'],
        'invitedAt'          => ['type' => ['string', 'null'], 'format' => 'date-time', 'description' => 'When staff last sent the invitation to the account; its link works for 48 hours.'],
        'invitationDelivery' => ['type' => ['string', 'null'], 'enum' => ['queued', 'sending', 'accepted', 'unknown', 'failed', 'cancelled', null], 'description' => 'What became of the newest invitation of an `invited` account, as in the outbox; `cancelled` also when its link was ended. Null for every other account and when no mail is known.'],
    ]];

    private const array VERSION = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => ['type' => 'integer', 'minimum' => 1]]];

    private const array IDS = ['type' => 'array', 'maxItems' => AddressInput::SHARE_MAX, 'uniqueItems' => true, 'items' => ['type' => 'string', 'format' => 'uuid']];

    private const array SHARE = ['type' => 'object', 'required' => ['revision', 'personIds', 'company', 'addressIds', 'contactIds'], 'additionalProperties' => false, 'properties' => [
        'revision'   => ['type' => 'integer', 'minimum' => 1],
        'personIds'  => self::IDS,
        'company'    => ['type' => 'boolean'],
        'addressIds' => self::IDS,
        'contactIds' => self::IDS,
    ]];

    private const array FIELDS = [
        'kind'            => ['type' => 'string', 'enum' => PersonInput::KINDS],
        'companyName'     => ['type' => ['string', 'null'], 'maxLength' => PersonInput::COMPANY_MAX],
        'vatId'           => ['type' => ['string', 'null'], 'description' => 'Spaces, dots and hyphens are dropped; stored in capitals.'],
        PersonInput::MAIN => self::SOMEBODY,
    ];

    private const array INITIAL_CONTACTS = ['type' => 'array', 'maxItems' => 5, 'description' => 'Contact details of the new customer: the company\'s for a company, else the person\'s.', 'items' => ['type' => 'object', 'required' => ['kind', 'value'], 'additionalProperties' => false, 'properties' => [
        'kind'  => ['type' => 'string', 'enum' => [PersonInput::ADDRESS, 'phone', 'mobile', 'fax']],
        'value' => ['type' => 'string', 'maxLength' => 254],
        'label' => ['type' => ['string', 'null'], 'maxLength' => 60],
    ]]];

    private const array CREATE = ['type' => 'object', 'additionalProperties' => false, 'properties' => self::FIELDS + ['contacts' => self::INITIAL_CONTACTS]];

    private const array CHANGE = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => ['type' => 'integer', 'minimum' => 1]] + self::FIELDS];

    public string $model;

    /** @var list<string> Lifecycle commands offered in the directory. Writes recheck the actor under lock. */
    public array $actions;

    /** @param array<string, ?string>|null $mainPerson */
    public function __construct(
        public string $id,
        #[ApiProperty(openapiContext: ['type' => 'string', 'enum' => PersonInput::KINDS])]
        public string $kind,
        public ?string $companyName,
        public ?string $vatId,
        #[ApiProperty(description: 'Who entered kind, company name and VAT id.', openapiContext: ['type' => 'string', 'enum' => ['customer', 'staff']])]
        public string $source,
        public ?string $sharedAt,
        #[ApiProperty(description: 'The company name, else the name of the main person, else their address.')]
        public string $name,
        #[ApiProperty(openapiContext: ['type' => 'string', 'enum' => ['active', 'trash']])]
        public string $status,
        public ?string $trashedAt,
        public string $createdAt,
        public string $updatedAt,
        public int $version,
        #[ApiProperty(description: 'Null only for a company without a person.', openapiContext: self::MAIN_PERSON)]
        public ?array $mainPerson,
        public ?string $customerNumber,
        #[ApiProperty(openapiContext: ['type' => 'string', 'enum' => ['record', 'legacy']])]
        public string $owner = 'record',
        bool $delete = false,
        bool $restore = false,
        public int $personCount = 1,
    ) {
        $this->model = 'person';
        $this->actions = match (true) {
            !$delete            => [],
            'trash' !== $status => ['trash'],
            $restore            => ['restore', 'delete'],
            default             => ['delete'],
        };
    }

    public static function row(PersonRecord|LegacyCustomer $record, bool $delete, bool $restore, bool $accounts): self
    {
        if ($record instanceof LegacyCustomer) {
            $created = $record->created->format(\DATE_ATOM);

            return new self(
                $record->id,
                'person',
                null,
                null,
                'customer',
                null,
                $record->name,
                'trash' === $record->status ? 'trash' : 'active',
                null,
                $created,
                $created,
                $record->version,
                [
                    'id'          => $record->id, PersonInput::ADDRESS => $record->address, 'firstName' => null, 'lastName' => $record->name === $record->address ? null : $record->name,
                    'locale'      => $record->locale, 'profileSource' => 'customer', 'sharedAt' => null, 'verifiedAt' => null,
                    'account'     => 'pending' === $record->status ? 'invited' : $record->status,
                    'lastLoginAt' => $record->login?->format(\DATE_ATOM), 'invitedAt' => null, 'invitationDelivery' => null,
                ],
                $record->customerNumber,
                'legacy',
                $delete,
                $restore,
            );
        }

        return self::of($record, $delete, $restore, $accounts);
    }

    public static function of(PersonRecord $record, bool $delete = false, bool $restore = false, bool $accounts = true): self
    {
        $customer = $record->customer;
        $person = $record->person;

        return new self(
            $customer->id,
            $customer->kind->value,
            $customer->companyName,
            $customer->vatId,
            $customer->source->value,
            $customer->sharedAt?->format(\DATE_ATOM),
            $record->name(),
            $customer->status->value,
            $customer->trashedAt?->format(\DATE_ATOM),
            $customer->createdAt->format(\DATE_ATOM),
            $customer->updatedAt->format(\DATE_ATOM),
            $customer->revision,
            isset($person) ? [
                'id'                 => $person->id,
                PersonInput::ADDRESS => $person->email,
                'firstName'          => $person->firstName,
                'lastName'           => $person->lastName,
                'function'           => $person->function,
                'locale'             => $person->locale,
                'profileSource'      => $person->profileSource->value,
                'sharedAt'           => $person->sharedAt?->format(\DATE_ATOM),
            ] + ($accounts ? [
                'verifiedAt'         => $person->verifiedAt?->format(\DATE_ATOM),
                'account'            => $record->account,
                'lastLoginAt'        => $record->lastLoginAt?->format(\DATE_ATOM),
                'invitedAt'          => $record->invitedAt?->format(\DATE_ATOM),
                'invitationDelivery' => $record->invitationDelivery,
            ] : []) : null,
            $record->customerNumber,
            'record',
            $delete,
            $restore,
            $record->personCount,
        );
    }
}
