<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\PasswordCheckProcessor;

/**
 * The body of the anonymous, read-only `POST /api/password/check`: the page behind a reset link asks whether the
 * link can still be used, before the person types a password. It is a POST only so the token stays out of the address
 * and the logs; nothing is consumed or written. The processor reads the raw JSON.
 */
#[ApiResource(shortName: 'PasswordCheck', operations: [new Post(
    uriTemplate: '/password/check',
    status: 204,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '204' => new Response('The link can still set a password. Nothing changed.'),
            '400' => new Response('The body is not a JSON object.', new \ArrayObject(self::PROBLEM)),
            '410' => new Response('`link_invalid`: the link is unknown, expired, already used or no longer matches the account.', new \ArrayObject(self::PROBLEM)),
            '413' => new Response('The body exceeds 4 KiB; nothing is read.', new \ArrayObject(self::PROBLEM)),
            '429' => new Response('`rate_limited`: shares the redemption budget of the acceptance; see `Retry-After`.', new \ArrayObject(self::PROBLEM)),
            '503' => new Response('`store_unavailable`: the limiter store is down; nothing is checked.', new \ArrayObject(self::PROBLEM)),
        ],
        summary: 'Checks whether a reset link can still be used.',
        description: 'Same-origin JSON only; read-only.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: PasswordCheckProcessor::class,
)])]
final readonly class PasswordCheck
{
    private const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['minLength' => 43, 'maxLength' => 43])]
        public string $token,
        #[ApiProperty(description: 'Website entry only: form token of purpose account-reset.', required: false)]
        public ?int $ts0 = null,
        #[ApiProperty(required: false)]
        public ?int $ts = null,
        #[ApiProperty(required: false)]
        public ?string $nonce = null,
        #[ApiProperty(required: false)]
        public ?string $sig = null,
    ) {
    }
}
