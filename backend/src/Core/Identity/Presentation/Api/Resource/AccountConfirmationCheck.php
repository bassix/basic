<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\RegistrationProcessor;

/** Read-only check of a confirmation link with its own form token and budget. Nothing is consumed. */
#[ApiResource(shortName: 'AccountConfirmationCheck', operations: [
    new Post(
        uriTemplate: '/account/confirm/check',
        status: 204,
        cacheHeaders: ['no_store' => true],
        openapi: new Operation(
            responses: [
                '204' => new Response('The link can be redeemed. Nothing is consumed or activated.'),
                '400' => new Response('The body is not a JSON object.', new \ArrayObject(self::PROBLEM)),
                '409' => new Response('Registration is no longer open; nothing consumed.'),
                '410' => new Response('`link_invalid`: the link is unknown, expired, revoked, already used or no longer matches the account; ' .
                'nothing changed.', new \ArrayObject(self::PROBLEM)),
                '413' => new Response('The body exceeds 4 KiB; nothing is read.', new \ArrayObject(self::PROBLEM)),
                '422' => new Response('Invalid form token or unknown member; nothing consumed.', new \ArrayObject(self::PROBLEM)),
                '429' => new Response('`rate_limited`: too many read-only checks from this client; see `Retry-After`.', new \ArrayObject(self::PROBLEM)),
                '503' => new Response('`store_unavailable`: the limiter store is down; nothing is checked.', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Checks a confirmation link without consuming it.',
            description: 'Form token of purpose `confirm` (`GET /api/forms/token?form=confirm`), same-origin JSON only.',
        ),
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        name: 'account_confirm_check',
        processor: RegistrationProcessor::class,
    ),
])]
final readonly class AccountConfirmationCheck
{
    private const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['minLength' => 43, 'maxLength' => 43])]
        public string $token,
        #[ApiProperty(description: 'Honeypot, must be empty.', required: true)]
        public string $hp,
        #[ApiProperty(required: true)]
        public int $ts0,
        #[ApiProperty(required: true)]
        public int $ts,
        #[ApiProperty(required: true)]
        public string $nonce,
        #[ApiProperty(required: true)]
        public string $sig,
    ) {
    }
}
