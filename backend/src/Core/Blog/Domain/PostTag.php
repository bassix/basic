<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

/** Flat tag membership uses the same portable relational pattern as category membership. */
class PostTag
{
    public function __construct(public readonly string $postId, public readonly string $termId)
    {
        BlogContent::uuid($postId);
        BlogContent::uuid($termId);
    }
}
