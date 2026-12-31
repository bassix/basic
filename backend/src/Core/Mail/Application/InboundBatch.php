<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

final readonly class InboundBatch
{
    /** @param list<InboundMessage> $messages */
    public function __construct(
        public string $accountId,
        public ?string $mailboxAddress,
        public int $uidValidity,
        public array $messages,
        public int $highestScannedUid,
        public bool $hasMore,
        public bool $cursorReset,
    ) {
    }
}
