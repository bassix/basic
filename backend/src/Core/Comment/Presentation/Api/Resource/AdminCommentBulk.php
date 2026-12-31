<?php

declare(strict_types=1);

namespace App\Core\Comment\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use App\Core\Comment\Presentation\Api\AdminCommentState;

#[ApiResource(operations: [new Post(
    uriTemplate: '/admin/comments/bulk',
    defaults: ['_action' => 'comments.read', '_fresh_password' => 'comment_bulk'],
    stateless: false,
    status: 200,
    read: false,
    deserialize: false,
    validate: false,
    processor: AdminCommentState::class,
)], normalizationContext: ['skip_null_values' => false])]
final readonly class AdminCommentBulk
{
    /** @param list<array{id: string, changed: bool, reason: ?string}> $items */
    public function __construct(public array $items)
    {
    }
}
