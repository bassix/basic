<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Newsletter\Presentation\Api\NewsletterTokenProcessor;

/** The body of `POST /api/newsletter/confirm` (R-30-13): the token of the confirmation mail. Only this POST confirms; a GET of the page changes nothing. */
#[ApiResource(shortName: 'NewsletterConfirmation', operations: [new Post(
    uriTemplate: '/newsletter/confirm',
    status: 204,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '204' => new Response('The subscriber is `confirmed`; the token is used up and a consent record with the text version was written.'),
            '400' => new Response('The body is not a JSON object.', new \ArrayObject(self::PROBLEM)),
            '410' => new Response('`link_invalid`: the token is malformed, unknown, expired (7 days) or already used; nothing changed.', new \ArrayObject(self::PROBLEM)),
            '413' => new Response('The body exceeds 1 KiB; nothing is read.', new \ArrayObject(self::PROBLEM)),
            '415' => new Response('The content type is not `application/json`.', new \ArrayObject(self::PROBLEM)),
            '429' => new Response('`rate_limited`: too many attempts from this client; see `Retry-After`.', new \ArrayObject(self::PROBLEM)),
            '503' => new Response('`store_unavailable`: the limiter store is down.', new \ArrayObject(self::PROBLEM)),
        ],
        summary: 'Confirms a newsletter sign-up with the token of the confirmation mail.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    name: NewsletterTokenProcessor::CONFIRM,
    processor: NewsletterTokenProcessor::class,
)])]
final readonly class NewsletterConfirmation
{
    public const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['pattern' => '^[A-Za-z0-9_-]{22}$'])]
        public string $token,
    ) {
    }
}
