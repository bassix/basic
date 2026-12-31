<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** Untrusted headers and body from one inbound IMAP message; the consumer validates correlation. */
final readonly class InboundMessage
{
    /** @param list<string> $references
     * @param list<array{name:string,bytes:int,part:string,type?:string,encoding?:int}> $attachments
     * @param list<string>                                                              $reportedTo
     */
    public function __construct(
        public int $uid,
        public ?string $messageId,
        public ?string $inReplyTo,
        public array $references,
        public ?string $reportedFrom,
        public array $reportedTo,
        public \DateTimeImmutable $receivedAt,
        public string $text,
        public bool $attachmentPresent,
        public int $size,
        public bool $contentUnavailable = false,
        public array $attachments = [],
        public int $attachmentCount = 0,
        public string $textState = 'complete',
        public string $subject = '',
        public bool $fault = false,
        public bool $automatic = false,
    ) {
    }
}
