<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** The checked fields of one RFC 3464 report; nothing else of the report is kept. */
final readonly class DsnReport
{
    public function __construct(
        public ?string $reportMessageId,
        public string $intentId,
        public string $recipient,
        public string $action,
        public string $status,
        public ?string $proof = null,
        /** The Message-ID the report gives to the mail: it has to be the one that went out. Null when it gives only the id. */
        public ?string $messageId = null,
        /** The Message-ID it gives to the mail is none of ours: a relay replaced it, or the report is about another mail. */
        public bool $foreignMessageId = false,
    ) {
    }
}
