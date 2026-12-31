<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Domain;

/** R-30-10: only `confirmed` subscribers ever receive a campaign; `pending` waits for the double opt-in link. */
enum SubscriberStatus: string
{
    case Pending = 'pending';
    case Confirmed = 'confirmed';
    case Unsubscribed = 'unsubscribed';
    case Bounced = 'bounced';
    case Blocked = 'blocked';
    case Trash = 'trash';
}
