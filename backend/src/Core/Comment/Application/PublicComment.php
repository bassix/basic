<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

/** Public allowlist: no moderation state, account, address, hash or post snapshot. */
final readonly class PublicComment
{
    /** @param list<PublicComment> $replies */
    public function __construct(
        public string $id,
        public string $name,
        public string $kind,
        public string $createdAt,
        public bool $edited,
        public string $message,
        public array $replies = [],
    ) {
    }
}
