<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use App\Core\Identity\Presentation\Api\CustomerAccountProcessor;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** Each action owns its permission and freshness policy before the envelope is decoded. */
#[ApiResource(operations: [
    new Post(
        uriTemplate: '/admin/customers/bulk/deactivate',
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        stateless: false,
        status: 200,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Post(
        uriTemplate: '/admin/customers/bulk/reactivate',
        defaults: ['_action' => 'customers.write', '_fresh_password' => false],
        stateless: false,
        status: 200,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Post(
        uriTemplate: '/admin/customers/bulk/trash',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        stateless: false,
        status: 200,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Post(
        uriTemplate: '/admin/customers/bulk/restore',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        stateless: false,
        status: 200,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
    new Post(
        uriTemplate: '/admin/customers/bulk/delete',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        stateless: false,
        status: 200,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerAccountProcessor::class,
        extraProperties: [Availability::PREFIX => '/admin/legacy-customers', Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
    ),
])]
final class CustomerBulk
{
}
