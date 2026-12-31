<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\HeldAddresses;

/** The subscribers in every state: also somebody who unsubscribed is known until the deletion for good. */
final readonly class SubscriberHeldAddresses implements HeldAddresses
{
    public function __construct(private Subscribers $subscribers)
    {
    }

    public function held(array $addresses): array
    {
        return $this->subscribers->emailsAmong($addresses);
    }
}
