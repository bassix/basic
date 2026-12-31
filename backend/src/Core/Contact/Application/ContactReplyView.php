<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactReply;
use App\Core\Mail\Application\MailHistory;

final readonly class ContactReplyView
{
    /** @param list<array{name:string,bytes:int,part:string,type?:string,encoding?:int}> $attachments */
    public function __construct(public string $id, public string $message, public string $subject, public string $status, public string $createdAt, public ?ContactStaff $author, public string $direction, public ?string $reportedFrom, public bool $attachmentPresent, public array $attachments = [], public int $attachmentCount = 0, public string $textState = 'complete', public bool $automatic = false)
    {
    }
    public static function of(ContactReply $reply, MailHistory $history, ?ContactStaff $author): self
    {
        return new self($reply->id, $reply->message, $reply->subject, 'incoming' === $reply->direction ? 'received' : ($history->deliveryOf(SendContactReply::OCCASION, $reply->id) ?? 'unavailable'), $reply->createdAt->format(\DATE_ATOM), $author, $reply->direction, $reply->reportedFrom, $reply->attachmentPresent, $reply->attachments ?? [], $reply->attachmentCount, $reply->textState, $reply->automatic);
    }
}
