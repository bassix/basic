<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\OwnCommentProcessor;

/** Session-bound visitor submission; author identity and any stored name come from the live account. */
#[ApiResource(operations: [new Post(
    uriTemplate: '/account/comments',
    defaults: ['_action' => 'account.access', '_fresh_password' => false],
    stateless: false,
    status: 202,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '202' => new Response('Accepted; identical for pending, spam, honeypot, too-fast and duplicate.'),
            '400' => new Response('A JSON object is required.'),
            '401' => new Response('No live authenticated session.'),
            '403' => new Response('No customer profile, foreign Origin or closed post.'),
            '404' => new Response('Comments, customers or blog off, content model v3, or unpublished post/language.'),
            '413' => new Response('Body exceeds 64 KiB.'),
            '422' => new Response('Invalid token, fields or parent. Values are never echoed.'),
            '429' => new Response('Comment client, account or site budget exhausted; see Retry-After.'),
            '503' => new Response('Comment storage is temporarily unavailable.'),
        ],
        summary: 'Submits a customer comment without retaining an e-mail address.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: OwnCommentProcessor::class,
)])]
final readonly class OwnComment
{
    public function __construct(
        public string $post,
        public string $locale,
        public string $message,
        public string $hp,
        public int $ts0,
        public int $ts,
        public string $nonce,
        public string $sig,
        public ?string $name = null,
        public ?string $parent = null,
        public ?string $challenge = null,
    ) {
    }
}
