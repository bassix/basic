<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactRequest;

/** A contact request as the admin reads it (R-32-24): every field and `extra`, never the hashes of the anti-spam chain. */
final readonly class ContactRequestView
{
    /**
     * @param array<string, mixed>        $extra
     * @param list<ContactAttachmentView> $attachments of one request; the list leaves them out
     */
    public function __construct(
        public string $id,
        public string $name,
        public string $email,
        public ?string $subject,
        public string $message,
        public string $locale,
        public string $status,
        public array $extra,
        public \DateTimeImmutable $createdAt,
        public ?ContactStaff $assignee,
        public array $attachments = [],
        public ?string $restorationStatus = null,
        public bool $unreadReply = false,
        public bool $replyWarning = false,
        public ?string $replyUpdatedAt = null,
    ) {
    }

    /** @param list<ContactAttachmentView> $attachments */
    public function withAttachments(array $attachments): self
    {
        return new self($this->id, $this->name, $this->email, $this->subject, $this->message, $this->locale, $this->status, $this->extra, $this->createdAt, $this->assignee, $attachments, $this->restorationStatus, $this->unreadReply, $this->replyWarning, $this->replyUpdatedAt);
    }

    public static function of(ContactRequest $request, ?ContactStaff $assignee = null): self
    {
        return new self($request->id, $request->name, $request->email, $request->subject, $request->message, $request->locale, $request->status()->value, $request->extra(), $request->createdAt, $assignee, restorationStatus: $request->restorationStatus()?->value, unreadReply: $request->unreadReply, replyWarning: $request->replyWarning, replyUpdatedAt: $request->replyUpdatedAt);
    }
}
