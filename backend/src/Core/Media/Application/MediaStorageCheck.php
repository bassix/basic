<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface MediaStorageCheck
{
    public const int RETENTION_DAYS = 30;

    /**
     * Compare the media volume with the database (call under the media write lock).
     *
     * @return list<array{code: string, id: string, repaired: bool}>
     */
    public function check(bool $repair, bool $hashes = false): array;

    /** @return array{count: int, bytes: int} Removed private image originals under the media write lock. */
    public function prune(int $days): array;
}
