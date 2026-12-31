<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Application\Registration;
use App\Core\CustomerAccount\Presentation\Api\RegistrationAdminProcessor;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * A registration as staff see it (plan 31, 6.3 and 8.1). `version` is its generation: every change raises it and ends
 * the link of the mail. Whether a link is open is told, the link never.
 */
#[ApiResource(shortName: 'CustomerRegistration', operations: [
    new Post(
        uriTemplate: '/admin/customer-registrations/{id}/trash',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        requirements: ['id' => self::ID],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: ['409' => new Response('`version_conflict`, or `state_conflict` for one that is in the trash.')],
            summary: 'Moves a registration to the trash.',
            description: 'The link of the mail is dead, and the address cannot register again until the registration is restored or deleted.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true),
        ),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: RegistrationAdminProcessor::class,
        extraProperties: self::AREA,
    ),
    new Post(
        uriTemplate: '/admin/customer-registrations/{id}/restore',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        requirements: ['id' => self::ID],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: ['409' => new Response('`version_conflict`, or `state_conflict`: not in the trash, or with a violation on `email`: `pending` for another pending registration, `has_account` for an account of the address.')],
            summary: 'Takes a registration out of the trash.',
            description: 'It is pending for another 14 days, without a link: the holder registers again and gets a new one.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true),
        ),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: RegistrationAdminProcessor::class,
        extraProperties: self::AREA,
    ),
    new Delete(
        uriTemplate: '/admin/customer-registrations/{id}',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        requirements: ['id' => self::ID],
        stateless: false,
        openapi: new Operation(
            responses: [
                '204' => new Response('The registration and its mails are erased.'),
                '409' => new Response('`version_conflict`, or `state_conflict` for a pending one: move it to the trash first.'),
                '503' => new Response('`store_unavailable`: the erasure ledger cannot be written; nothing is deleted.'),
            ],
            summary: 'Deletes a registration that ended or lies in the trash for good.',
            description: 'Its id is written to the erasure ledger first, so a restore from a backup does not bring it back.',
            requestBody: new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => self::VERSION]]), required: true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: RegistrationAdminProcessor::class,
        extraProperties: self::AREA,
    ),
])]
final readonly class CustomerRegistration
{
    public const array AREA = [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]];

    private const string ID = '[0-9a-fA-F-]{36}';

    private const array VERSION = ['type' => 'object', 'required' => ['version'], 'additionalProperties' => false, 'properties' => ['version' => ['type' => 'integer', 'minimum' => 1]]];

    public function __construct(
        public string $id,
        public string $email,
        public ?string $firstName,
        public ?string $lastName,
        public string $locale,
        #[ApiProperty(description: '`expired`: nobody confirmed it within 14 days; `trash`: staff moved it there.', openapiContext: ['type' => 'string', 'enum' => ['pending', 'expired', 'trash']])]
        public string $status,
        #[ApiProperty(description: 'Until when the link of the last mail works; null without one, for example after a restore.')]
        public ?string $linkExpiresAt,
        #[ApiProperty(description: 'When its 14 days began: at the registration, at a restore or when the holder registered again after it had ended.')]
        public string $pendingSince,
        public string $createdAt,
        public int $version,
    ) {
    }

    public static function of(Registration $registration): self
    {
        return new self(
            $registration->id,
            $registration->email,
            $registration->firstName,
            $registration->lastName,
            $registration->locale,
            $registration->status->value,
            $registration->expiresAt?->format(\DATE_ATOM),
            $registration->pendingSince->format(\DATE_ATOM),
            $registration->createdAt->format(\DATE_ATOM),
            $registration->generation,
        );
    }
}
