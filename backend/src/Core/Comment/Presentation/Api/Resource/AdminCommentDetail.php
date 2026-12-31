<?php

declare(strict_types=1);

namespace App\Core\Comment\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Comment\Application\CommentAdministration;
use App\Core\Comment\Presentation\Api\AdminCommentState;

/** @phpstan-import-type AdminCommentItem from CommentAdministration */
#[ApiResource(operations: [new Get(
    uriTemplate: '/admin/comments/{id}',
    defaults: ['_action' => 'comments.read'],
    requirements: ['id' => '[0-9a-fA-F-]{36}'],
    stateless: false,
    provider: AdminCommentState::class,
)], normalizationContext: ['skip_null_values' => false])]
final readonly class AdminCommentDetail
{
    /** @param AdminCommentItem $comment
     * @param list<AdminCommentItem> $thread
     */
    public function __construct(public array $comment, public array $thread)
    {
    }
}
