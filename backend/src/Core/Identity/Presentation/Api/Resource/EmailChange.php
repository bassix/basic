<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\EmailChangeProcessor;

/** Core own-account action, available independently of customer registration and module state. */
#[ApiResource(operations: [new Post(
    uriTemplate: '/me/email',
    defaults: ['_action' => 'me.email', '_fresh_password' => false],
    stateless: false,
    status: 202,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '202' => new Response('Accepted, irrespective of address availability. The current address still works.'),
            '401' => new Response('No authenticated account.'),
            '422' => new Response('Invalid password, address, entry, own_address, or unknown member.'),
            '429' => new Response('Password, account change or registration mail allowance exhausted.'),
            '503' => new Response('Limiter unavailable; nothing changed.'),
        ],
        summary: 'Requests a confirmed change of the own sign-in address.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: EmailChangeProcessor::class,
)])]
final readonly class EmailChange
{
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['format' => 'email', 'maxLength' => 254])]
        public string $newEmail,
        #[ApiProperty(required: true, openapiContext: ['format' => 'password'])]
        public string $password,
        #[ApiProperty(openapiContext: ['enum' => ['admin', 'account'], 'description' => 'Defaults to the session entry; needs its access right.'])]
        public ?string $entry = null,
    ) {
    }
}
