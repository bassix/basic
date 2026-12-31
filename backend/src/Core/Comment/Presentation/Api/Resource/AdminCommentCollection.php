<?php

declare(strict_types=1);

namespace App\Core\Comment\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Comment\Application\CommentAdministration;
use App\Core\Comment\Presentation\Api\AdminCommentState;

/** @phpstan-import-type AdminCommentItem from CommentAdministration */
#[ApiResource(operations: [new Get(
    uriTemplate: '/admin/comments',
    defaults: ['_action' => 'comments.read'],
    stateless: false,
    provider: AdminCommentState::class,
)], normalizationContext: ['skip_null_values' => false])]
final readonly class AdminCommentCollection
{
    /** @param list<AdminCommentItem> $items
     * @param array<string, int> $counts
     */
    public function __construct(
        public array $items,
        public int $total,
        public int $page,
        public int $pages,
        public array $counts,
    ) {
    }
}
