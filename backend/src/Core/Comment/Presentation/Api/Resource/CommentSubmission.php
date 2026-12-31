<?php

declare(strict_types=1);

namespace App\Core\Comment\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Comment\Presentation\Api\CommentProcessor;

/** The guest contract; raw JSON admission runs before deserialization or field validation. */
#[ApiResource(shortName: 'CommentSubmission', operations: [new Post(
    uriTemplate: '/comments/submissions',
    status: 202,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '202' => new Response('Identical accepted receipt for pending, spam, honeypot, too-fast and duplicate submissions.'),
            '400' => new Response('A JSON object is required.'),
            '403' => new Response('The post is closed or only customers may comment.'),
            '404' => new Response('Module off, content model v3 or unpublished post/language.'),
            '413' => new Response('Body exceeds 64 KiB.'),
            '415' => new Response('Only application/json is accepted.'),
            '422' => new Response('Invalid token, fields, parent or challenge. Values are never echoed.'),
            '429' => new Response('Comment budget exhausted: Retry-After gives the wait in seconds.'),
        ],
        summary: 'Submits a guest comment without reading a session.',
        description: 'Admission: honeypot, comment token (3 seconds), own client/address/site budgets, duplicate, '
            . 'field and parent validation, heuristic, optional challenge. All visitor comments wait for moderation.',
    ),
    output: CommentReceipt::class,
    read: false,
    deserialize: false,
    validate: false,
    processor: CommentProcessor::class,
)])]
final readonly class CommentSubmission
{
    public function __construct(
        #[ApiProperty(required: true)]
        public string $post,
        #[ApiProperty(required: true)]
        public string $locale,
        #[ApiProperty(required: true, openapiContext: ['minLength' => 1, 'maxLength' => 60])]
        public string $name,
        #[ApiProperty(required: true, openapiContext: ['format' => 'email', 'maxLength' => 254])]
        public string $email,
        #[ApiProperty(required: true, openapiContext: ['minLength' => 2, 'maxLength' => 2000])]
        public string $message,
        public string $hp,
        #[ApiProperty(required: true)]
        public int $ts0,
        #[ApiProperty(required: true)]
        public int $ts,
        #[ApiProperty(required: true, openapiContext: ['pattern' => '^[0-9a-f]{32}$'])]
        public string $nonce,
        #[ApiProperty(required: true, openapiContext: ['pattern' => '^[0-9a-f]{64}$'])]
        public string $sig,
        public ?string $parent = null,
        public ?string $challenge = null,
    ) {
    }
}
