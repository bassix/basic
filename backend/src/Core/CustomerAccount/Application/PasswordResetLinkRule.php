<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\PasswordResetLinks;

/**
 * Whether a link for a new password could be used at this moment (plan 31, R-31-35, R-31-38). The check of the link, the
 * redemption and the guard of the waiting mail ask here, so no mail goes out whose link is refused. The rule takes no
 * lock: the redemption asks it again under the lock of the customer.
 */
final readonly class PasswordResetLinkRule
{
    public function __construct(private PasswordResetLinks $links, private CustomerAccounts $accounts)
    {
    }

    /**
     * @return array{'ended'|'account'|'version'|null, ?CustomerCredentials} what stands against the link, and whose
     *                                                                       account it is
     */
    public function judge(AreaLink $link, \DateTimeImmutable $now): array
    {
        if (!$this->links->usable($link, $now)) {
            return ['ended', null];
        }
        $holder = $this->accounts->credentialsById($link->accountId);

        if (!$holder instanceof CustomerCredentials || !$holder->account->active) {
            return ['account', null];
        }

        return [$holder->account->securityVersion !== $link->securityVersion ? 'version' : null, $holder];
    }
}
