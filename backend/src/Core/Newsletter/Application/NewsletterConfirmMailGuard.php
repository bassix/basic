<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberStatus;
use App\Core\Shared\Application\NotificationGuard;

/** A queued confirmation mail goes out only while its subscriber still waits for exactly this link: erased, confirmed, unsubscribed or re-requested ones cancel it. */
final readonly class NewsletterConfirmMailGuard implements NotificationGuard
{
    public function __construct(private Subscribers $subscribers)
    {
    }

    public function refusal(string $occasion, string $recordId): ?string
    {
        if (SubscribeToNewsletter::MAIL !== $occasion) {
            return null;
        }
        $parts = Subscriber::ofRecordId($recordId);
        $subscriber = null === $parts ? null : $this->subscribers->byId($parts[0]);

        return null === $parts || !$subscriber instanceof Subscriber || SubscriberStatus::Pending !== $subscriber->status() || $subscriber->mailsSent() !== $parts[1] || null === $subscriber->confirmHash() ? 'newsletter_confirm_obsolete' : null;
    }
}
