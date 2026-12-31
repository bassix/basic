<?php

declare(strict_types=1);

namespace App\Core\Comment\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use App\Core\Comment\Presentation\Api\AdminCommentState;

#[ApiResource(operations: [new Post(
    uriTemplate: '/admin/comments/{id}/replies',
    defaults: ['_action' => 'comments.moderate', '_fresh_password' => false],
    requirements: ['id' => '[0-9a-fA-F-]{36}'],
    stateless: false,
    status: 201,
    read: false,
    deserialize: false,
    validate: false,
    processor: AdminCommentState::class,
)])]
final readonly class AdminCommentReply
{
    public function __construct(public string $id)
    {
    }
}
