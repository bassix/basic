<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Post;
use App\Core\Customers\Presentation\Api\AddressState;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

#[ApiResource(operations: [
    new Get(uriTemplate: '/me/addresses', defaults: ['_action' => 'account.access'], stateless: false, provider: AddressState::class),
    new Get(uriTemplate: '/admin/customers/{id}/addresses', uriVariables: ['id'], defaults: ['_action' => 'customers.read'], requirements: ['id' => '[0-9a-f-]{36}'], stateless: false, provider: AddressState::class, extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]]),
    new Post(uriTemplate: '/me/addresses', defaults: ['_action' => 'account.access', '_fresh_password' => false], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: AddressState::class, extraProperties: ['change' => 'create']),
    new Patch(uriTemplate: '/me/addresses/{id}', uriVariables: ['id'], defaults: ['_action' => 'account.access', '_fresh_password' => false], requirements: ['id' => '[0-9a-f-]{36}'], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: AddressState::class, extraProperties: ['change' => 'edit']),
    new Post(uriTemplate: '/me/addresses/{id}/default', uriVariables: ['id'], defaults: ['_action' => 'account.access', '_fresh_password' => false], requirements: ['id' => '[0-9a-f-]{36}'], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: AddressState::class, extraProperties: ['change' => 'default']),
    new Delete(uriTemplate: '/me/addresses/{id}', uriVariables: ['id'], defaults: ['_action' => 'account.access', '_fresh_password' => false], requirements: ['id' => '[0-9a-f-]{36}'], stateless: false, status: 204, read: false, deserialize: false, validate: false, processor: AddressState::class, extraProperties: ['change' => 'remove']),
])]
final readonly class Addresses
{
    /** @param list<array<string,string|bool>> $items
     * @param array<string,string|bool>|null $successor
     */
    public function __construct(public array $items, public int $total, public int $max, public int $page, public int $pages, public string $version, public ?array $successor)
    {
    }
}
