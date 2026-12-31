<?php

declare(strict_types=1);

namespace App\Core\Contact\Domain;

use App\Core\Shared\Domain\ComposedText;

/**
 * A visitor's request as it was accepted (R-31-03): the validated fields, the locale of the form (the mails are rendered
 * in it), the client only as an HMAC hash and the content hash of the double-POST guard (R-95-11, R-95-17), the
 * build-out's extra fields as JSON (R-31-04) and the processing status (R-32-24). The record knows no recipient, header or
 * sender: those come from the operator's routing when a mail is created (R-95-50).
 */
class ContactRequest
{
    public readonly string $name;
    public readonly ?string $subject;

    public bool $unreadReply = false;
    public bool $replyWarning = false;
    public ?string $replyUpdatedAt = null;
    public int $threadOrder = 0;

    private ?ContactRequestStatus $priorStatus = null;

    private ?\DateTimeImmutable $restoredAt = null;

    /** @param array<string, mixed> $extra */
    public function __construct(
        public readonly string $id,
        string $name,
        public readonly string $email,
        ?string $subject,
        public readonly string $message,
        public readonly string $locale,
        private ContactRequestStatus $status,
        public readonly string $ipHash,
        public readonly string $contentHash,
        private readonly array $extra,
        public readonly \DateTimeImmutable $createdAt,
        public ?string $assigneeId = null,
    ) {
        $this->name = ComposedText::bounded($name, 100);
        $this->subject = null === $subject ? null : ComposedText::bounded($subject, 150);
    }

    /**
     * R-95-11 compares declared answers by name and verified uploads by identity, independent of form order.
     *
     * @param array<string, mixed> $answers
     * @param list<string>         $uploadIds
     */
    public static function contentHash(string $name, string $email, ?string $subject, string $message, array $answers = [], array $uploadIds = []): string
    {
        // Preserve the existing key for ordinary messages across a deployment.
        if ([] === $answers && [] === $uploadIds) {
            return hash('sha256', implode("\x1f", [$name, $email, $subject ?? '', $message]));
        }
        ksort($answers, \SORT_STRING);
        sort($uploadIds, \SORT_STRING);

        // The guard runs before validation, so even malformed text must have an unambiguous representation.
        return hash('sha256', serialize([$name, $email, $subject ?? '', $message, $answers, $uploadIds]));
    }

    public function markReply(\DateTimeImmutable $now, bool $warning): void
    {
        if ($warning) {
            $this->replyWarning = true;
        } else {
            $this->unreadReply = true;
        }

        // Keep microseconds on all engines, even with a fixed or adjusted clock.
        if (null !== $this->replyUpdatedAt && $now <= new \DateTimeImmutable($this->replyUpdatedAt)) {
            $now = new \DateTimeImmutable($this->replyUpdatedAt)->modify('+1 microsecond');
        }
        $this->replyUpdatedAt = $now->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.u\Z');
    }

    public function status(): ContactRequestStatus
    {
        return $this->status;
    }

    /**
     * Moves the request within the inbox (`new`, `read`, `done`, in any direction; the same state again changes nothing).
     * The quarantine is neither entered nor left this way: a spam request leaves it only through the release.
     *
     * @return bool false when the change is not allowed; nothing changed
     */
    public function changeStatus(ContactRequestStatus $status): bool
    {
        if (!$status->isInbox() || !$this->status->isInbox()) {
            return false;
        }
        $this->status = $status;

        return true;
    }

    /** Moves a request from the inbox into quarantine without scheduling mail. */
    public function markSpam(): bool
    {
        if (!$this->status->isInbox()) {
            return false;
        }
        $this->status = ContactRequestStatus::Spam;

        return true;
    }

    public function restorationStatus(): ?ContactRequestStatus
    {
        return $this->priorStatus;
    }

    public function trash(): bool
    {
        if (ContactRequestStatus::Trash === $this->status) {
            return false;
        }
        $this->priorStatus = $this->status;
        $this->status = ContactRequestStatus::Trash;

        return true;
    }

    public function restore(\DateTimeImmutable $at): bool
    {
        if (ContactRequestStatus::Trash !== $this->status || !$this->priorStatus instanceof ContactRequestStatus) {
            return false;
        }
        $this->status = $this->priorStatus;
        $this->priorStatus = null;
        $this->restoredAt = $at;

        return true;
    }

    public function restoredAt(): ?\DateTimeImmutable
    {
        return $this->restoredAt;
    }

    public function assign(?string $assigneeId): void
    {
        $this->assigneeId = $assigneeId;
    }

    public function isNew(): bool
    {
        return ContactRequestStatus::New === $this->status;
    }

    /** @return array<string, mixed> */
    public function extra(): array
    {
        return $this->extra;
    }
}
