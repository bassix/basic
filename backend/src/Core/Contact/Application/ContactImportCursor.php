<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** Opaque mailbox identity and bounded scan progress; no message content or account credentials. */
final readonly class ContactImportCursor
{
    public function __construct(
        public string $sourceKey,
        public ?int $uidValidity,
        public int $lastUid,
        public int $importedCount,
        public int $unmatchedCount,
        public int $failureCount,
        public \DateTimeImmutable $updatedAt,
        public bool $mailboxUnavailable = false,
        public int $historyUid = 0,
        public int $historyEnd = 0,
        public bool $hasMore = false,
        public ?string $pending = null,
        public bool $historyFailed = false,
        public ?string $historyPending = null,
    ) {
    }
}
