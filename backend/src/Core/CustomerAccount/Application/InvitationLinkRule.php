<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\InvitationLinks;
use App\Core\Shared\Application\CustomerRegistrationMode;

/**
 * Whether an invitation could be accepted at this moment (plan 31, R-31-35, R-31-38, R-31-100). The check of the link,
 * the acceptance and the guard of the waiting mail ask here, so no mail goes out whose link is refused. The rule takes
 * no lock: the acceptance asks it again under its locks.
 */
final readonly class InvitationLinkRule
{
    public function __construct(private InvitationLinks $links, private CustomerAccounts $accounts, private CustomerRegistrationMode $mode)
    {
    }

    /**
     * @return array{'ended'|'account'|'closed'|'state'|'trash'|'version'|null, ?AccountHolder} what stands against the
     *                                                                                          link, and whose account it is
     */
    public function judge(AreaLink $link, \DateTimeImmutable $now): array
    {
        if (!$this->links->usable($link, $now)) {
            return ['ended', null];
        }
        $holder = $this->accounts->holderOfAccount($link->accountId);

        return [match (true) {
            !$holder instanceof AccountHolder                                   => 'account',
            'off' === $this->mode->current()                                    => 'closed',
            AccountState::Invited !== $holder->state                            => 'state',
            $holder->trashed                                                    => 'trash',
            $holder->securityVersion !== $link->securityVersion                 => 'version',
            1 !== \count($this->accounts->holdersOf($holder->customerId) ?? []) => 'state',
            default                                                             => null,
        }, $holder];
    }
}
