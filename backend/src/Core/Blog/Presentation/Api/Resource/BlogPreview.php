<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use App\Core\Blog\Presentation\Api\BlogPreviewProcessor;

#[ApiResource(operations: [new Post(
    uriTemplate: '/admin/blog/preview',
    defaults: ['_action' => 'blog.write', '_fresh_password' => false],
    stateless: false,
    status: 200,
    openapi: new Operation(summary: 'Render unsaved blog Markdown with the public safe image/gallery pipeline. Stores nothing.', requestBody: new RequestBody('Explicit locale and UTF-8 Markdown, at most 262144 bytes. Empty source is allowed. Unknown members are refused.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['locale', 'bodyMarkdown'], 'properties' => [
        'locale' => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']], 'bodyMarkdown' => ['type' => 'string', 'maxLength' => 262144],
    ]]]]), true)),
    read: false,
    deserialize: false,
    validate: false,
    processor: BlogPreviewProcessor::class,
)])]
final readonly class BlogPreview
{
    public function __construct(public string $bodyHtml)
    {
    }
}
