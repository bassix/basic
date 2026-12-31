<?php

declare(strict_types=1);

namespace App\Core\Contact\Domain;

/** Internal note, assignment or staff status change. This record is never passed to a mail renderer. */
class ContactActivity
{
    public private(set) int $orderKey = 0;

    private function __construct(
        public readonly string $id,
        public readonly string $contactId,
        public readonly string $kind,
        public readonly ?string $message,
        public readonly ?string $status,
        public ?string $authorId,
        public readonly \DateTimeImmutable $createdAt,
        public readonly bool $assigned = false,
    ) {
    }

    public function recordOrder(int $order): void
    {
        $this->orderKey = $order;
    }

    public static function note(string $id, string $contactId, string $message, string $authorId, \DateTimeImmutable $at): self
    {
        return new self($id, $contactId, 'note', $message, null, $authorId, $at);
    }

    /** For assignments only, message stores the opaque assignee ID; assigned preserves the fact after account deletion. */
    public static function assignment(string $id, string $contactId, ?string $assigneeId, ?string $authorId, \DateTimeImmutable $at): self
    {
        return new self($id, $contactId, 'assignment', $assigneeId, null, $authorId, $at, null !== $assigneeId);
    }

    public static function lifecycle(string $id, string $contactId, string $kind, ContactRequestStatus $status, ?string $authorId, \DateTimeImmutable $at): self
    {
        return new self($id, $contactId, $kind, null, $status->value, $authorId, $at);
    }

    public static function status(string $id, string $contactId, ContactRequestStatus $status, string $authorId, \DateTimeImmutable $at): self
    {
        return new self($id, $contactId, 'status', null, $status->value, $authorId, $at);
    }
}
