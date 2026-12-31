<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Newsletter\Presentation\Api\NewsletterTokenProcessor;

/** The body of `POST /api/newsletter/unsubscribe` (R-30-15): the page's confirm button. The mail clients' one-click `POST` goes to `/newsletter/unsubscribe/<token>` instead (RFC 8058). */
#[ApiResource(shortName: 'NewsletterUnsubscription', operations: [new Post(
    uriTemplate: '/newsletter/unsubscribe',
    status: 204,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '204' => new Response('Idempotent and identical for a valid, an unknown and an already used token: the subscriber, if any, is `unsubscribed` and a `withdrawn` consent record was written.'),
            '400' => new Response('The body is not a JSON object.', new \ArrayObject(self::PROBLEM)),
            '413' => new Response('The body exceeds 1 KiB; nothing is read.', new \ArrayObject(self::PROBLEM)),
            '415' => new Response('The content type is not `application/json`.', new \ArrayObject(self::PROBLEM)),
        ],
        summary: 'Unsubscribes the owner of a per-subscriber token.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    name: NewsletterTokenProcessor::UNSUBSCRIBE,
    processor: NewsletterTokenProcessor::class,
)])]
final readonly class NewsletterUnsubscription
{
    public const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['pattern' => '^[0-9a-f]{32}\.[0-9a-f]{32}$'])]
        public string $token,
    ) {
    }
}
