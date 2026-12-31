<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** Private ID-only evidence, independent of credentials and excluded from read and export contracts. */
interface ResetMailRecords
{
    /**
     * Remember an unmarked identity mail inside its admission transaction; repeated notices are idempotent.
     *
     * @param ?string $entry the area whose account table holds the owner; null is the staff table of today
     */
    public function remember(string $recordId, string $userId, ?string $entry = null): void;

    /** @return iterable<list<string>> bounded batches of unmarked identity-mail record IDs */
    public function batchesFor(string $userId): iterable;

    /** Reads current stored account existence by ID, never by address or from a cached account. */
    public function orphanedOwnerOf(string $recordId): ?string;

    /** @return iterable<string> record IDs with no surviving account */
    public function orphanedRecordIds(): iterable;

    public function deleteFor(string $userId): void;
}
