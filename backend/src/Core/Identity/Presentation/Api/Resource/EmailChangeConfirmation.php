<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\EmailChangeConfirmationState;

/** Both entries redeem the same core link kind; the stored entry must match the requested route. */
#[ApiResource(operations: [
    new Post(
        uriTemplate: EmailChangeConfirmationState::CHECK,
        requirements: ['entry' => 'admin|account'],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('The target address of a usable link; nothing changed.'),
                '410' => new Response('link_invalid: unknown, expired, used, replaced or wrong-entry link.'),
                '422' => new Response('Invalid form token or unknown member.'),
                '429' => new Response('Check budget exhausted; see Retry-After.'),
                '503' => new Response('Limiter unavailable; nothing checked.'),
            ],
            summary: 'Read-only link check; email-change form token required.',
        ),
        output: EmailChangeTarget::class,
        read: false,
        deserialize: false,
        validate: false,
        processor: EmailChangeConfirmationState::class,
    ),
    new Post(
        uriTemplate: EmailChangeConfirmationState::CONFIRM,
        requirements: ['entry' => 'admin|account'],
        stateless: false,
        status: 204,
        openapi: new Operation(
            responses: [
                '204' => new Response('Address changed; a matching signed-in session is reissued.'),
                '410' => new Response('link_invalid: unknown, expired, used, replaced or wrong-entry link.'),
                '422' => new Response('Invalid form token or unknown member.'),
                '429' => new Response('Redemption budget exhausted; see Retry-After.'),
                '503' => new Response('Limiter unavailable; nothing checked.'),
            ],
            summary: 'Explicitly confirms a link; email-change form token required.',
        ),
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: EmailChangeConfirmationState::class,
    ),
])]
final readonly class EmailChangeConfirmation
{
    public function __construct(public string $token, public int $ts0, public int $ts, public string $nonce, public string $sig)
    {
    }
}
