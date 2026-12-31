<?php

declare(strict_types=1);

namespace App\Core\Contact\Domain;

/** Schema record for the DBAL-managed cursor; its Application DTO remains the read contract. */
final readonly class ContactImportCursorRecord
{
    public function __construct(
        public string $sourceKey,
        public bool $active,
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
