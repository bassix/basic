<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerRegistrationMode;

/**
 * Whether the link of a registration could be redeemed at this moment (plan 31, R-31-50, R-31-96, R-31-125). The check of the
 * link, the redemption and the guard of the waiting mail ask here, so no mail goes out whose link is refused. The rule
 * takes no lock: a decision that writes asks it again under the locks.
 */
final readonly class RegistrationLinkRule
{
    public function __construct(private \App\Core\Customers\Application\Person\ConfirmedMailbox $mailbox, private CustomerAccounts $accounts, private CustomerRegistrationMode $mode, private Clock $clock)
    {
    }

    /** @return array{'closed'|'ended'|'account'|'trash'|'others'|null, ?AddressStanding} what stands against the link, and what is known of the address */
    public function judge(Registration $registration): array
    {
        $standing = $this->accounts->standingOf($registration->email);

        return [match (true) {
            'open' !== $this->mode->current()                                                           => 'closed',
            !$registration->hasLiveLink($this->clock->now())                                            => 'ended',
            null !== $this->mailbox->legacyCustomer($registration->email), null !== $standing?->account => 'account',
            true === $standing?->trashed                                                                => 'trash',
            false === $standing?->admitsRegistration()                                                  => 'others',
            default                                                                                     => null,
        }, $standing];
    }
}
