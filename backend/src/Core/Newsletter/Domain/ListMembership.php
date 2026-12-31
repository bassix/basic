<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Domain;

/** One subscriber on one list; `unique(list, subscriber)` keeps it single. Removed with the list and with the erasure of the person. */
class ListMembership
{
    public function __construct(
        public readonly string $id,
        public readonly string $listId,
        public readonly string $subscriberId,
        public readonly \DateTimeImmutable $createdAt,
    ) {
    }
}
