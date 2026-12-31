<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Application\AccountActions;
use App\Core\CustomerAccount\Presentation\Api\CustomerCommentProcessor;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** A comment of the signed-in customer under the rules of Comments (plan 31, section 6.1). */
#[ApiResource(shortName: 'CustomerComment', operations: [new Post(
    uriTemplate: '/customer/comments',
    defaults: ['_action' => AccountActions::ACCESS, '_fresh_password' => false],
    stateless: false,
    status: 202,
    openapi: new Operation(
        responses: [
            '202' => new Response('Accepted; the same answer for a comment that waits, spam, a filled honeypot and a duplicate.'),
            '400' => new Response('The body is not a JSON object.'),
            '401' => new Response('No valid customer session.'),
            '403' => new Response('Foreign origin, a content type other than JSON, or a post without comments.'),
            '404' => new Response('The customer area or Comments is unavailable or off, or no such published post in this language.'),
            '413' => new Response('The body exceeds 64 KiB.'),
            '422' => new Response('Invalid form token, field or parent. Values are never repeated.'),
            '429' => new Response('A comment window is spent, with `Retry-After`.'),
            '503' => new Response('The comments cannot be stored at the moment.'),
        ],
        summary: 'Submits a comment as the signed-in customer.',
        description: 'The form token has the purpose `comment`. The author is the customer of the session, with the name they see in their account; `name` counts only when there is none.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: CustomerCommentProcessor::class,
    extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
)])]
final readonly class CustomerComment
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
