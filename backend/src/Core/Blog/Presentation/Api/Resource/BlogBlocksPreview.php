<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use App\Core\Blog\Presentation\Api\BlogBlocksPreviewProcessor;

#[ApiResource(operations: [new Post(
    uriTemplate: '/admin/blog/blocks-preview',
    defaults: ['_action' => 'blog.write', '_fresh_password' => false],
    stateless: false,
    status: 200,
    openapi: new Operation(summary: 'Validate unsaved page blocks like a save and return them as the public site would show them in one language. Stores nothing.', requestBody: new RequestBody('Explicit locale and the block list in the shape of the pages API. Unknown members are refused; an invalid block answers 422 with the same violations as a save.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['locale', 'blocks'], 'properties' => [
        'locale' => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']], 'blocks' => ['type' => 'array', 'items' => ['type' => 'object']],
    ]]]]), true)),
    read: false,
    deserialize: false,
    validate: false,
    processor: BlogBlocksPreviewProcessor::class,
)])]
final readonly class BlogBlocksPreview
{
    /** @param list<array<string, mixed>> $blocks */
    public function __construct(public array $blocks)
    {
    }
}
