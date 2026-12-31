<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/**
 * What became of the invitations staff sent (#2513): published for the customer area, which owns the links and their
 * mails. Customers asks for the accounts of one page at once.
 */
interface InvitationDeliveries
{
    /**
     * @param list<string> $accountIds accounts that are `invited`
     *
     * @return array<string, string> by account: `queued`, `sending`, `accepted`, `unknown`, `failed` or `cancelled`; an account
     *                               without an invitation mail is left out
     */
    public function of(array $accountIds): array;
}
