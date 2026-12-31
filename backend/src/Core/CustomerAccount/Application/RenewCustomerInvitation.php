<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\InvitationLinks;

/**
 * The invitation of an account that still waits, asked for by the invited person through a registration (plan 31, row D3i).
 *
 * It takes no lock of its own, the caller holds two: the address, which an acceptance and the trash take as well, and
 * the fence of the mail queue, inside which a deactivation and an invitation by staff write. So none of them ends the links of
 * the account while a new one is being stored.
 */
final readonly class RenewCustomerInvitation implements RenewsInvitations
{
    public function __construct(private CustomerAccounts $accounts, private InvitationLinks $links, private InvitationMail $mail)
    {
    }

    public function renewed(string $accountId, string $email, string $locale, \DateTimeImmutable $now): RenewedInvitation
    {
        $link = $this->links->issue($now);

        return new RenewedInvitation($accountId, $link, $this->mail->of($link, $accountId, $email, null, $locale), $now);
    }

    public function store(RenewedInvitation $invitation): void
    {
        $version = $this->accounts->invitedVersion($invitation->accountId) ?? throw new RegistrationMoved('The account is not invited any more.');
        $this->links->store($invitation->link, $invitation->accountId, $version, $invitation->at);
    }

    public function balance(string $id, \DateTimeImmutable $now): void
    {
        $this->links->end($id, $now);
    }
}
