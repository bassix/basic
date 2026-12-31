<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

final readonly class CommentPage
{
    public const int THREADS_PER_PAGE = 20;

    /** @param list<PublicComment> $items */
    public function __construct(
        public int $count,
        public int $page,
        public int $pages,
        public array $items,
        public string $state = 'open',
    ) {
    }
}
