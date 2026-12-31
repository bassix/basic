<?php

declare(strict_types=1);

namespace App\Core\Contact\Domain;

use App\Core\Shared\Domain\ComposedText;

/** Immutable submitted content; the originating request owns its retention. */
final class ContactReply
{
    public readonly string $subject;

    public private(set) int $orderKey = 0;

    /** @param list<array{name:string,bytes:int,part:string,type?:string,encoding?:int}>|null $attachments */
    public function __construct(
        public readonly string $id,
        public readonly string $contactId,
        string $subject,
        public readonly string $message,
        public readonly \DateTimeImmutable $createdAt,
        public readonly ?string $authorId = null,
        public readonly string $direction = 'outgoing',
        public readonly ?string $reportedFrom = null,
        public readonly ?string $sourceKey = null,
        public readonly ?int $uidValidity = null,
        public readonly ?int $imapUid = null,
        public readonly ?string $messageIdHash = null,
        public readonly bool $attachmentPresent = false,
        public readonly ?string $answer = null,
        public readonly bool $quoted = false,
        public readonly ?array $attachments = [],
        public readonly int $attachmentCount = 0,
        public readonly string $textState = 'complete',
        public readonly bool $automatic = false,
    ) {
        $this->subject = ComposedText::bounded($subject, 200);
    }

    public function recordOrder(int $order): void
    {
        $this->orderKey = $order;
    }

    /** @param list<array{name:string,bytes:int,part:string,type?:string,encoding?:int}> $attachments */
    public static function incoming(string $id, string $contactId, string $message, string $reportedFrom, string $sourceKey, int $uidValidity, int $imapUid, ?string $messageIdHash, bool $attachmentPresent, \DateTimeImmutable $receivedAt, array $attachments = [], int $attachmentCount = 0, string $textState = 'complete', bool $automatic = false): self
    {
        return new self($id, $contactId, '', $message, $receivedAt, null, 'incoming', $reportedFrom, $sourceKey, $uidValidity, $imapUid, $messageIdHash, $attachmentPresent, attachments: $attachments, attachmentCount: $attachmentCount, textState: $textState, automatic: $automatic);
    }
}
