<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

/** Relational membership keeps category filtering portable across all three engines. */
class PostCategory
{
    public function __construct(public readonly string $postId, public readonly string $termId)
    {
        BlogContent::uuid($postId);
        BlogContent::uuid($termId);
    }
}
