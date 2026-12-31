<?php

declare(strict_types=1);

namespace App\Tests\Support\Api;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\GetCollection;
use App\Tests\Support\ProbeAdminRecordProvider;

/**
 * A test-only admin resource (ProbeKernel): two operations that declare `users.read` the way the admin packages do,
 * served by a spy provider whose answer carries a canary, so a test sees whether data was read or left the server.
 */
#[ApiResource(shortName: 'ProbeAdminRecord', operations: [
    new Get(uriTemplate: '/admin/_probe/records/{id}', defaults: ['_action' => 'users.read'], stateless: false, provider: ProbeAdminRecordProvider::class),
    new GetCollection(uriTemplate: '/admin/_probe/records', defaults: ['_action' => 'users.read'], stateless: false, provider: ProbeAdminRecordProvider::class),
])]
final readonly class ProbeAdminRecord
{
    public const string CANARY = 'canary-admin-record-7f3a';

    public function __construct(public string $id, public string $secret = self::CANARY)
    {
    }
}
