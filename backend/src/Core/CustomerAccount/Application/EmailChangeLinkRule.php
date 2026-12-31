<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\OwnProfile;
use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\EmailChangeLinks;

/**
 * Whether the link for a new address could be confirmed at this moment (plan 31, R-31-35, R-31-38). The check of the
 * link, the confirmation and the guard of the waiting mail ask here, so no mail goes out whose link is refused. The
 * rule takes no lock: the confirmation asks it again under its locks. Who the caller is plays no part here; that the
 * link counts only in a session of its account is the confirmation's own question.
 */
final readonly class EmailChangeLinkRule
{
    public function __construct(private EmailChangeLinks $links, private CustomerAccounts $accounts, private OwnProfile $profile)
    {
    }

    /**
     * @return array{'ended'|'account'|'version'|'taken'|null, ?CustomerCredentials} what stands against the link, and
     *                                                                               the account it belongs to
     */
    public function judge(AreaLink $link, \DateTimeImmutable $now): array
    {
        $address = $link->newEmail;

        if (null === $address || !$this->links->usable($link, $now)) {
            return ['ended', null];
        }
        $holder = $this->accounts->credentialsById($link->accountId);

        if (!$holder instanceof CustomerCredentials || !$holder->account->active) {
            return ['account', null];
        }

        if ($holder->account->securityVersion !== $link->securityVersion) {
            // A new password, "End all sessions" or anything else that raised the version since the request.
            return ['version', $holder];
        }

        return [$this->profile->heldByAnother($holder->account->personId, $address) ? 'taken' : null, $holder];
    }
}
