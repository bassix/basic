<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\InvitationAcceptProcessor;

/**
 * The body of the anonymous `POST /api/invitations/accept` (R-32-31 step 6). The processor reads the raw JSON, so
 * nothing is deserialized or echoed; this class is the documented contract. Address and profiles are bound to the
 * invitation on the server and cannot be sent.
 */
#[ApiResource(shortName: 'InvitationAcceptance', operations: [new Post(
    uriTemplate: '/invitations/accept',
    status: 204,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '204' => new Response('The password is set and the account is active; sign in as usual. No session is created.'),
            '400' => new Response('The body is not a JSON object.', new \ArrayObject(self::PROBLEM)),
            '410' => new Response('`link_invalid`: the link is unknown, expired, revoked, already used or no longer matches the account; nothing changed.', new \ArrayObject(self::PROBLEM)),
            '413' => new Response('The body exceeds 4 KiB; nothing is read.', new \ArrayObject(self::PROBLEM)),
            '422' => new Response('Nothing changed and the link stays usable. `token_invalid` or `token_expired` (form token), `invalid_request` for another member, `validation` with one violation for `password` (`required`, `too_short`, `too_long`, `compromised`), or `password_check_unavailable` (send again later).', new \ArrayObject(self::PROBLEM)),
            '429' => new Response('`rate_limited`: too many redemption attempts from this client; see `Retry-After`.', new \ArrayObject(self::PROBLEM)),
            '503' => new Response('`store_unavailable`: the limiter store is down; nothing is checked.', new \ArrayObject(self::PROBLEM)),
        ],
        summary: 'Accepts an invitation by setting the own password.',
        description: 'Form token of purpose `invite` (`GET /api/forms/token?form=invite`), same-origin JSON only.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: InvitationAcceptProcessor::class,
)])]
final readonly class InvitationAcceptance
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
