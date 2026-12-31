<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource\Person;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use App\Core\Customers\Presentation\Api\Person\PersonProcessor;

/** The bulk envelope of today (`{items: [{id, version}]}`); each action owns its permission and freshness policy. */
#[ApiResource(shortName: 'CustomerPersonBulk', operations: [
    new Post(
        uriTemplate: '/admin/customers/bulk/trash',
        defaults: ['_action' => 'customers.delete', '_fresh_password' => true],
        stateless: false,
        status: 200,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: PersonProcessor::class,
        extraProperties: CustomerPerson::PERSON_MODEL,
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
        processor: PersonProcessor::class,
        extraProperties: CustomerPerson::PERSON_MODEL,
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
        processor: PersonProcessor::class,
        extraProperties: CustomerPerson::PERSON_MODEL,
    ),
])]
final class CustomerPersonBulk
{
}
