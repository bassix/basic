<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

/** Published boundary for comments: only current, public v4 posts in the requested language. */
interface CommentPosts
{
    public function find(string $post, string $locale): ?CommentPost;
}
