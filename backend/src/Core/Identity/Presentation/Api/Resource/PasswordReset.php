<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\PasswordRecoveryProcessor;

/**
 * The body of the anonymous `POST /api/password/reset` (R-32-11, R-95-34). The processor reads the raw JSON, so nothing
 * is deserialized or echoed; this class is the documented contract.
 */
#[ApiResource(shortName: 'PasswordReset', operations: [new Post(
    uriTemplate: '/password/reset',
    status: 204,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '202' => new Response('The honeypot was filled: nothing was checked or changed.'),
            '204' => new Response('The password is set; every session and every other open link of the account ended. Sign in again. No session is created.'),
            '400' => new Response('The body is not a JSON object.', new \ArrayObject(self::PROBLEM)),
            '410' => new Response('`link_invalid`: the link is unknown, expired, already used or no longer matches the account; nothing changed. Request a new link.', new \ArrayObject(self::PROBLEM)),
            '413' => new Response('The body exceeds 4 KiB; nothing is read.', new \ArrayObject(self::PROBLEM)),
            '422' => new Response('Nothing changed and the link stays usable. `token_invalid` or `token_expired` (form token), `invalid_request` for another member, `validation` with one violation for `password` (`required`, `too_short`, `too_long`, `compromised`), or `password_check_unavailable` (send again later).', new \ArrayObject(self::PROBLEM)),
            '429' => new Response('`rate_limited`: too many redemption attempts from this client; see `Retry-After`.', new \ArrayObject(self::PROBLEM)),
            '503' => new Response('`store_unavailable`: the limiter store is down; nothing is checked.', new \ArrayObject(self::PROBLEM)),
        ],
        summary: 'Sets a new password through a reset link.',
        description: 'Form token of purpose `reset` for the admin or `account-reset` for the website (`GET ' .
            '/api/forms/token?form=reset`), same-origin JSON only.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: PasswordRecoveryProcessor::class,
)])]
final readonly class PasswordReset
{
    public const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['minLength' => 43, 'maxLength' => 43])]
        public string $token,
        #[ApiProperty(required: true, openapiContext: ['format' => 'password', 'minLength' => 8, 'maxLength' => 128])]
        public string $password,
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
