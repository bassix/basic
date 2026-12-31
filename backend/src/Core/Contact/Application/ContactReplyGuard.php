<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Shared\Application\NotificationGuard;

/** A deleted parent must not be resurrected by a queued delivery. */
final readonly class ContactReplyGuard implements NotificationGuard
{
    public function __construct(private ContactReplies $replies, private ContactRequests $requests)
    {
    }
    public function refusal(string $occasion, string $recordId): ?string
    {
        if (SendContactReply::OCCASION !== $occasion) {
            return null;
        }
        $reply = $this->replies->get($recordId);

        $contact = $reply instanceof ContactReply ? $this->requests->get($reply->contactId) : null;

        return !$contact instanceof ContactRequest || ContactRequestStatus::Trash === $contact->status() ? 'contact_deleted' : null;
    }
}
