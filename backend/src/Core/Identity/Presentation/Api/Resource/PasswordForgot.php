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
 * The body of the anonymous `POST /api/password/forgot` (R-32-11, R-95-15). The processor reads the raw JSON, so nothing
 * is deserialized or echoed; this class is the documented contract.
 */
#[ApiResource(shortName: 'PasswordForgot', operations: [new Post(
    uriTemplate: '/password/forgot',
    status: 202,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '202' => new Response('Always the same, whether an account exists or not: an active account outside its 15-minute cooldown receives a reset link valid for 60 minutes.'),
            '400' => new Response('The body is not a JSON object.', new \ArrayObject(PasswordReset::PROBLEM)),
            '413' => new Response('The body exceeds 4 KiB; nothing is read.', new \ArrayObject(PasswordReset::PROBLEM)),
            '422' => new Response('`token_invalid` or `token_expired` (form token), or `invalid_request` for another member.', new \ArrayObject(PasswordReset::PROBLEM)),
            '429' => new Response('`rate_limited`: too many requests from this client or for this address; see `Retry-After`.', new \ArrayObject(PasswordReset::PROBLEM)),
            '503' => new Response('`store_unavailable`: the limiter store is down; nothing is checked.', new \ArrayObject(PasswordReset::PROBLEM)),
        ],
        summary: 'Requests a password reset link.',
        description: 'Form token of purpose `forgot` for the admin or `account-forgot` for the website (`GET ' .
            '/api/forms/token?form=forgot`), same-origin JSON only.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    name: PasswordRecoveryProcessor::FORGOT,
    processor: PasswordRecoveryProcessor::class,
)])]
final readonly class PasswordForgot
{
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['format' => 'email', 'maxLength' => 254])]
        public string $email,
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
