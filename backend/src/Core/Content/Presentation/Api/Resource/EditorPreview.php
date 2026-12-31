<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use App\Core\Content\Presentation\Api\EditorState;

/** Shared preview: content.read plus either editor's write permission, enforced by EditorState and PageEditor. */
#[ApiResource(
    operations: [new Post(
        uriTemplate: '/admin/pages/preview',
        defaults: ['_action' => 'content.read', '_fresh_password' => false],
        stateless: false,
        status: 200,
        read: false,
        deserialize: false,
        validate: false,
        processor: EditorState::class,
    )],
    normalizationContext: ['skip_null_values' => false],
)]
final readonly class EditorPreview
{
    /** @param list<array{blocks: list<array<string, mixed>>}> $contents */
    public function __construct(public array $contents)
    {
    }
}
