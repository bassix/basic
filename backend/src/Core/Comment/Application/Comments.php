<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

use App\Core\Comment\Domain\Comment;

interface Comments
{
    public function publicPage(string $post, string $locale, int $page): CommentPage;

    public function duplicate(string $post, string $hash, \DateTimeImmutable $since): bool;

    public function acceptsParent(string $parent, string $post, string $locale): bool;

    public function add(Comment $comment): void;

    public function find(string $id): ?Comment;

    /** @return list<string> */
    public function oldSpam(\DateTimeImmutable $before): array;
}
