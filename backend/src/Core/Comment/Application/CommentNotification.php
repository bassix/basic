<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

use App\Core\Comment\Domain\Comment;

/** Called inside admission's transaction; delivery capacity never decides whether a comment is stored. */
interface CommentNotification
{
    public function plan(Comment $comment): void;
}
