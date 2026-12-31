<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\OwnDataState;

#[ApiResource(operations: [
    new Get(
        uriTemplate: '/account/export',
        defaults: ['_action' => 'account.export'],
        stateless: false,
        openapi: new Operation(
            responses: [
                '200' => new Response('Own account JSON attachment with no-store and nosniff; filename account.json.'),
                '401' => new Response('No authenticated session.'),
                '403' => new Response('The account lacks permission.'),
                '429' => new Response('Five exports per account per hour exhausted; see Retry-After.'),
                '503' => new Response('The export allowance store is unavailable.'),
            ],
            summary: 'Downloads the own account data as a JSON attachment; five per hour.',
        ),
        output: false,
        provider: OwnDataState::class,
    ),
    new Post(
        uriTemplate: '/account/close',
        defaults: ['_action' => 'account.close', '_fresh_password' => false],
        stateless: false,
        status: 204,
        openapi: new Operation(
            responses: [
                '204' => new Response('Customer access closed. This browser ends; other staff sessions stay valid.'),
                '401' => new Response('The authenticated account or session has ended.'),
                '403' => new Response('The account lacks permission, or the origin is foreign.'),
                '422' => new Response('Wrong password, invalid body or unknown member; nothing changed.'),
                '429' => new Response('The session entry password allowance is exhausted; see Retry-After.'),
                '503' => new Response('The password allowance store is unavailable; nothing changed.'),
            ],
            summary: 'Closes own customer access without erasing any account data.',
        ),
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: OwnDataState::class,
    ),
])]
final readonly class OwnData
{
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['format' => 'password', 'maxLength' => 128])]
        public string $password,
    ) {
    }
}
