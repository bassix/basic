<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\CustomerAccountProcessor;
use App\Core\Identity\Presentation\Api\CustomerAccountProvider;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** Private customer facts; addresses appear only in the authorised response body. */
#[ApiResource(shortName: 'CustomerAccount', operations: [
    new Post(
        uriTemplate: '/admin/legacy-customers/{id}/number',
        defaults: ['_action' => 'customers.write', '_fresh_password' => true],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 204,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
    ),
    new Post(
        uriTemplate: '/admin/customers/invitations',
        defaults: ['_action' => 'customers.invite', '_fresh_password' => true],
        stateless: false,
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['customerNumber']],
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Patch(
        uriTemplate: '/admin/customers/{id}',
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['customerNumber']],
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::CONTEXT => ['skip_null_values' => false], Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/deactivate',
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['customerNumber']],
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::CONTEXT => ['skip_null_values' => false], Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/reactivate',
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['customerNumber']],
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::CONTEXT => ['skip_null_values' => false], Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/invite',
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['customerNumber']],
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::CONTEXT => ['skip_null_values' => false], Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/trash',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['customerNumber']],
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::CONTEXT => ['skip_null_values' => false], Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Post(
        uriTemplate: '/admin/customers/{id}/restore',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        status: 200,
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['customerNumber']],
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::CONTEXT => ['skip_null_values' => false], Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Delete(
        uriTemplate: '/admin/customers/{id}',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::CONTEXT => ['skip_null_values' => false], Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Get(
        uriTemplate: '/admin/customers/{id}',
        defaults: ['_action' => 'customers.read'],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['customerNumber']],
        provider: CustomerAccountProvider::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::CONTEXT => ['skip_null_values' => false], Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Get(
        uriTemplate: '/admin/customers/{id}/export',
        defaults: ['_action' => 'customers.read'],
        requirements: ['id' => '[0-9a-fA-F-]{36}'],
        stateless: false,
        openapi: new Operation(responses: [
            '200' => new Response('Account JSON attachment with no-store and nosniff; filename customer-account.json.'),
            '401' => new Response('No authenticated staff session.'),
            '403' => new Response('Missing customers.read or admin.access.'),
            '404' => new Response('No customer account with this id.'),
            '429' => new Response('Five exports per requesting staff account per hour exhausted; see Retry-After.'),
            '503' => new Response('The export allowance store is unavailable.'),
        ]),
        output: false,
        provider: CustomerAccountProvider::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::CONTEXT => ['skip_null_values' => false], Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
])]
final readonly class CustomerAccount
{
    /**
     * @param list<string> $profiles
     * @param array{
     *     state: string,
     *     expiresAt: string,
     *     delivery: ?string,
     *     hint: ?string,
     * }|null $invitation
     */
    public function __construct(
        public string $id,
        public string $email,
        public ?string $displayName,
        public string $status,
        public array $profiles,
        public string $locale,
        public string $createdAt,
        public ?string $lastLoginAt,
        public bool $registered,
        public ?string $registeredAt,
        public ?string $confirmedAt,
        public ?string $restorationStatus,
        public ?array $invitation,
        public ?string $invitedAt,
        public int $version,
        public bool $registrationExpired,
        public ?string $reactivationStatus,
        public ?string $customerNumber = null,
    ) {
    }
}
