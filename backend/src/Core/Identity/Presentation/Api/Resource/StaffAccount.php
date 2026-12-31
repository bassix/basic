<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Application\StaffMember;
use App\Core\Identity\Presentation\Api\StaffAccessProcessor;
use App\Core\Identity\Presentation\Api\StaffInvitationProcessor;

/**
 * A staff account as the admins' user list shows it (R-32-34), the invitation operations on it (R-32-31 steps 1 to
 * 4 and 8), the profile change and the deactivation (R-32-34, step 9, R-32-35). Bodies are read raw; refusals are generic problems that echo nothing of the input.
 */
#[ApiResource(shortName: 'StaffAccount', operations: [
    new Get(
        uriTemplate: '/admin/users/{id}',
        defaults: ['_action' => 'users.read'],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        normalizationContext: ['skip_null_values' => false],
        provider: \App\Core\Identity\Presentation\Api\StaffProfilesProvider::class,
    ),
    new Get(
        uriTemplate: '/admin/users/{id}/profiles',
        defaults: ['_action' => 'users.profiles'],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        normalizationContext: ['skip_null_values' => false],
        provider: \App\Core\Identity\Presentation\Api\StaffProfilesProvider::class,
    ),
    new Post(
        uriTemplate: '/admin/users/invitations',
        defaults: ['_action' => 'users.invite', '_fresh_password' => true],
        stateless: false,
        openapi: new Operation(
            responses: [
                '201' => new Response('The new `pending` account with its open invitation; the mail is queued in the same transaction.'),
                '400' => new Response('The body is not a JSON object.'),
                '409' => new Response('An account with this normalized address exists (any status); nothing is created or changed.', new \ArrayObject(self::PROBLEM)),
                '413' => new Response('The body exceeds 4 KiB.'),
                '429' => new Response('The mail queue is full (`rate_limited`, `Retry-After`); nothing is created or changed.', new \ArrayObject(self::PROBLEM)),
                '422' => new Response('Nothing created. `invalid_request` for other members; `validation` with `violations`: `email` (`required`, `invalid`), `displayName` (`invalid`, `too_long`), `locale` (`invalid`), `profiles` (`required`, `invalid`).', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Invites a staff member by e-mail.',
            description: 'Creates a `pending` account without a password, an invitation valid for 48 hours and the invitation mail with a link from `APP_PUBLIC_BASE_URL`. `profiles` are exactly the chosen ones (`ROLE_ADMIN` only when listed). `locale` defaults to the site default language when it is an admin language, else `en`.',
            requestBody: new RequestBody('The account to invite.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['email', 'profiles'], 'additionalProperties' => false, 'properties' => [
                'email'       => ['type' => 'string', 'maxLength' => 254],
                'displayName' => ['type' => ['string', 'null'], 'maxLength' => 100],
                'locale'      => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']],
                'profiles'    => self::STAFF_PROFILES + ['minItems' => 1],
            ]]]]), true),
        ),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: StaffInvitationProcessor::class,
    ),
    new Post(
        uriTemplate: '/admin/users/{id}/invite',
        defaults: ['_action' => 'users.invite', '_fresh_password' => true],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('The account with its new open invitation; every earlier link is dead.'),
                '404' => new Response('No such account.', new \ArrayObject(self::PROBLEM)),
                '422' => new Response('The account is not `pending` (`validation`, violation `status` `not_pending`); password and profiles stay as they are.', new \ArrayObject(self::PROBLEM)),
                '429' => new Response('The mail queue is full (`rate_limited`, `Retry-After`); nothing is created or changed.', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Sends a new invitation to a pending account and revokes the open ones.',
            requestBody: new RequestBody('An empty JSON object; the body is not read.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object']]])),
        ),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: StaffInvitationProcessor::class,
    ),
    new Post(uriTemplate: '/admin/users/{id}/end-sessions', defaults: ['_action' => 'users.revoke', '_fresh_password' => true], stateless: false, status: 200, openapi: new Operation(responses: ['200' => new Response('Sessions ended; account state and permissions remain unchanged.'), '404' => new Response('No such account.'), '409' => new Response('own_account: use the own device list instead.')], summary: 'Ends every session and remembered device of another account.'), normalizationContext: ['skip_null_values' => false], read: false, deserialize: false, validate: false, processor: StaffAccessProcessor::class),
    new Post(
        uriTemplate: '/admin/users/{id}/revoke-invitation',
        defaults: ['_action' => 'users.revoke', '_fresh_password' => true],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('The account; its invitation is `revoked` (an account without an open invitation stays as it is).'),
                '404' => new Response('No such account.', new \ArrayObject(self::PROBLEM)),
                '422' => new Response('The account is not `pending` (`validation`, violation `status` `not_pending`).', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Revokes the open invitation of a pending account at once.',
            requestBody: new RequestBody('An empty JSON object; the body is not read.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object']]])),
        ),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: StaffInvitationProcessor::class,
    ),
    new Patch(
        uriTemplate: '/admin/users/{id}/profiles',
        defaults: ['_action' => 'users.profiles', '_fresh_password' => true],
        stateless: false,
        openapi: new Operation(
            responses: [
                '200' => new Response(
                    'The account with its profiles. A different set ends its sessions; '
                    . 'adding Customer to own unchanged staff profiles keeps only a rotated current session. '
                    . 'A pending invitation is invalidated and must be renewed.',
                ),
                '400' => new Response('The body is not a JSON object.'),
                '404' => new Response('No such account.', new \ArrayObject(self::PROBLEM)),
                '409' => new Response(
                    '`own_account`: own profiles are protected; `last_admin`: no `active` admin would remain (`pending` ones do not count); '
                    . '`customer_access_removal`: the profiles leave `ROLE_CUSTOMER` out, which erases the customer data, and the request does not carry `removeCustomerAccess: true`; '
                    . '`customers_module_off`: the same while the module Customers is off, with or without that member; nothing changed.',
                    new \ArrayObject(self::PROBLEM),
                ),
                '413' => new Response('The body exceeds 4 KiB.'),
                '422' => new Response('Nothing changed. `invalid_request` for other members; `validation` with `violations`: `profiles` (`required`, `invalid`), `removeCustomerAccess` (`invalid`), `status` (`deactivated`).', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Assigns the profiles of a staff account.',
            requestBody: new RequestBody('Exactly the profiles the account shall have. Taking `ROLE_CUSTOMER` away erases the customer data and needs `removeCustomerAccess: true`.', new \ArrayObject(self::PROFILES_BODY), true),
        ),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: StaffAccessProcessor::class,
    ),
    new Post(
        uriTemplate: '/admin/users/{id}/deactivate',
        defaults: ['_action' => 'users.deactivate', '_fresh_password' => true],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('The account, `deactivated`: every session ends at its next request, open invitation and reset links are dead, sign-in fails as for an unknown account. An already deactivated account stays as it is.'),
                '404' => new Response('No such account.', new \ArrayObject(self::PROBLEM)),
                '409' => new Response('`own_account`: own access is protected; `last_admin`: no `active` admin would remain; nothing changed.', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Deactivates a staff account; only an administrator may reactivate it.',
            requestBody: new RequestBody('An empty JSON object; the body is not read.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object']]])),
        ),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: StaffAccessProcessor::class,
    ),
    new Post(
        uriTemplate: '/admin/users/{id}/reactivate',
        defaults: ['_action' => 'users.deactivate', '_fresh_password' => true],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response(
                    'The account with its current and restorable/reactivatable state.',
                    new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/StaffAccount']]]),
                ),
                '404' => new Response('No such account.', new \ArrayObject(self::PROBLEM)),
                '409' => new Response(
                    'own_account: own access cannot change; last_admin: the last active administrator is protected; '
                    . 'state_conflict: the current state does not allow this operation. Nothing changed.',
                    new \ArrayObject(self::PROBLEM),
                ),
            ],
            summary: 'Reactivates with existing profiles and password; no sessions or links return. '
            . 'Passwordless accounts return to pending. Notify queues one account-reactivated mail.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => [
                'type'                 => 'object',
                'additionalProperties' => false,
                'properties'           => ['notify' => ['type' => 'boolean', 'default' => false]],
            ]]])),
        ),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: StaffAccessProcessor::class,
    ),
    new Post(
        uriTemplate: '/admin/users/{id}/trash',
        defaults: ['_action' => 'users.delete', '_fresh_password' => true],
        stateless: false,
        status: 200,
        openapi: new Operation(responses: [
            '200' => new Response('The account with its current and restorable/reactivatable state.', new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/StaffAccount']]])),
            '404' => new Response('No such account.', new \ArrayObject(self::PROBLEM)),
            '409' => new Response('own_account: own access cannot change; last_admin: the last active administrator is protected; state_conflict: the current state does not allow this operation. Nothing changed.', new \ArrayObject(self::PROBLEM)),
        ], summary: 'Moves an account to the trash; sessions and links end. Own account and last active administrator are protected.'),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: StaffAccessProcessor::class,
    ),
    new Post(
        uriTemplate: '/admin/users/{id}/restore',
        defaults: ['_action' => 'users.delete', '_fresh_password' => true],
        stateless: false,
        status: 200,
        openapi: new Operation(responses: [
            '200' => new Response('The account with its current and restorable/reactivatable state.', new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/StaffAccount']]])),
            '404' => new Response('No such account.', new \ArrayObject(self::PROBLEM)),
            '409' => new Response('own_account: own access cannot change; last_admin: the last active administrator is protected; state_conflict: the current state does not allow this operation. Nothing changed.', new \ArrayObject(self::PROBLEM)),
        ], summary: 'Restores the prior account state and role without sessions, links or mail. Requires the trash.'),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: StaffAccessProcessor::class,
    ),
    new Delete(
        uriTemplate: '/admin/users/{id}',
        defaults: ['_action' => 'users.delete', '_fresh_password' => true],
        stateless: false,
        openapi: new Operation(
            responses: [
                '204' => new Response('The account is gone for good with its invitations and reset requests; every session ends at its next request and sign-in fails as for an unknown account. Legal revisions keep the author id. One security record names actor and account id, no address or name.'),
                '404' => new Response('No such account.', new \ArrayObject(self::PROBLEM)),
                '409' => new Response('`own_account`: an admin cannot delete themselves; `last_admin`: no `active` admin would remain; `state_conflict`: move to the trash first. Nothing changed.', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Deletes a staff account in the trash permanently; a live account is refused with 409 state_conflict.',
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: StaffAccessProcessor::class,
    ),
])]
final readonly class StaffAccount
{
    public const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    private const array STAFF_PROFILES = [
        'type'  => 'array',
        'items' => ['type' => 'string', 'enum' => ['ROLE_ADMIN', 'ROLE_EDITORIAL', 'ROLE_CONTACT']],
    ];

    private const array PROFILES = [
        'type'  => 'array',
        'items' => ['type' => 'string', 'enum' => ['ROLE_ADMIN', 'ROLE_EDITORIAL', 'ROLE_CONTACT', 'ROLE_CUSTOMER']],
    ];

    private const array PROFILES_SCHEMA = ['schema' => ['type' => 'object', 'required' => ['profiles'], 'additionalProperties' => false, 'properties' => [
        'profiles'             => self::PROFILES + ['minItems' => 1],
        'removeCustomerAccess' => ['type' => 'boolean', 'default' => false, 'description' => 'Needed, as `true`, when `profiles` leaves `ROLE_CUSTOMER` out for an account that holds it: the addresses and everything else kept of this customer are then erased for good. Without it that request is refused with 409 `customer_access_removal`.'],
    ]]];

    private const array PROFILES_BODY = ['application/merge-patch+json' => self::PROFILES_SCHEMA, 'application/json' => self::PROFILES_SCHEMA];

    private const array INVITATION = ['type' => ['object', 'null'], 'required' => ['state', 'expiresAt', 'delivery', 'hint'], 'description' => 'The newest invitation of a `pending` account, null otherwise.', 'properties' => [
        'state'     => ['type' => 'string', 'enum' => ['open', 'expired', 'revoked', 'invalidated']],
        'expiresAt' => ['type' => 'string', 'format' => 'date-time'],
        'delivery'  => ['type' => ['string', 'null'], 'enum' => ['queued', 'sending', 'accepted', 'unknown', 'failed', 'cancelled', null], 'description' => 'State of the invitation mail; `queued` stays while no mail transport works.'],
        'hint'      => ['type' => ['string', 'null'], 'enum' => ['mail_transport', null], 'description' => '`mail_transport`: no mail transport is configured, so no invitation mail leaves; set `MAILER_DSN` or the mail account (step 33).'],
    ]];

    /**
     * @param list<string>                                                                   $profiles
     * @param array{state: string, expiresAt: string, delivery: ?string, hint: ?string}|null $invitation
     */
    public function __construct(
        #[ApiProperty(required: true)]
        public string $id,
        #[ApiProperty(required: true)]
        public string $email,
        #[ApiProperty(required: true)]
        public ?string $displayName,
        #[ApiProperty(required: true, openapiContext: ['enum' => ['pending', 'active', 'deactivated', 'trash']])]
        public string $status,
        #[ApiProperty(
            required: true,
            openapiContext: [
                'type'  => 'array',
                'items' => [
                    'type' => 'string',
                    'enum' => [
                        'ROLE_ADMIN',
                        'ROLE_EDITORIAL',
                        'ROLE_CONTACT',
                        'ROLE_CUSTOMER',
                    ],
                ],
            ]
        )]
        public array $profiles,
        #[ApiProperty(required: true, openapiContext: ['enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']])]
        public string $locale,
        #[ApiProperty(required: true, openapiContext: ['format' => 'date-time'])]
        public string $createdAt,
        #[ApiProperty(required: true, openapiContext: ['type' => ['string', 'null'], 'format' => 'date-time', 'description' => 'The last successful sign-in.'])]
        public ?string $lastLoginAt,
        #[ApiProperty(required: true, openapiContext: self::INVITATION)]
        public ?array $invitation,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null'], 'enum' => ['pending', 'active', null]])]
        public ?string $reactivationStatus = null,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null'], 'enum' => ['pending', 'active', 'deactivated', null]])]
        public ?string $restorationStatus = null,
    ) {
    }

    public static function of(StaffMember $member): self
    {
        $invitation = null === $member->invitation ? null : ['state' => $member->invitation['state'], 'expiresAt' => $member->invitation['expiresAt']->format(\DATE_ATOM), 'delivery' => $member->invitation['delivery'], 'hint' => $member->invitation['hint']];

        return new self($member->id, $member->email, $member->displayName, $member->status, $member->profiles, $member->locale, $member->createdAt->format(\DATE_ATOM), $member->lastLoginAt?->format(\DATE_ATOM), $invitation, $member->reactivationStatus, $member->restorationStatus);
    }
}
