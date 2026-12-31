<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\RegistrationProcessor;

/** Explicit confirmation with a password. The link purpose and account are stored on the server; this operation never signs in. */
#[ApiResource(shortName: 'AccountConfirmation', operations: [
    new Post(
        uriTemplate: '/account/confirm',
        status: 204,
        cacheHeaders: ['no_store' => true],
        openapi: new Operation(
            responses: [
                '204' => new Response('The password is set and the account is active; sign in as usual. No session is created.'),
                '400' => new Response('The body is not a JSON object.', new \ArrayObject(self::PROBLEM)),
                '409' => new Response('Registration is no longer open; nothing consumed.'),
                '410' => new Response('`link_invalid`: the link is unknown, expired, revoked, already used or no longer matches the account; ' .
                'nothing changed.', new \ArrayObject(self::PROBLEM)),
                '413' => new Response('The body exceeds 4 KiB; nothing is read.', new \ArrayObject(self::PROBLEM)),
                '422' => new Response(
                    'Nothing changed and the link stays usable. `token_invalid` or `token_expired` (form token), ' .
                    '`invalid_request` for another member, `validation` with one violation for `password` (`required`, ' .
                    '`too_short`, `too_long`, `compromised`), or `password_check_unavailable` (send again later).',
                    new \ArrayObject(self::PROBLEM)
                ),

                '429' => new Response('`rate_limited`: too many redemption attempts from this client; see `Retry-After`.', new \ArrayObject(self::PROBLEM)),
                '503' => new Response('`store_unavailable`: the limiter store is down; nothing is checked.', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Confirms a registration and sets its password without signing in.',
            description: 'Form token of purpose `confirm` (`GET /api/forms/token?form=confirm`), same-origin JSON only.',
        ),
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        name: 'account_confirm',
        processor: RegistrationProcessor::class,
    ),
])]
final readonly class AccountConfirmation
{
    private const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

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
