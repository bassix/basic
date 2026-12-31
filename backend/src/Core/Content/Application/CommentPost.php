<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

/** No editorial fields or content bodies cross the comment boundary. */
final readonly class CommentPost
{
    public function __construct(
        public string $id,
        public string $locale,
        public string $title,
        public string $address,
        public bool $open,
        public bool $customersOnly = false,
    ) {
    }
}
