<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

/**
 * An invited person registers instead of using the invitation: they get it again with a fresh link (plan 31, 8.1). The
 * registration decides that; it owns the windows, the lock of the address, the fence of the mail queue with its
 * transaction, and it queues the mail. The invitations implement this (#2513).
 *
 * Nobody outside may tell this row from another one (R-31-54), so the work is part of the contract: one token and one
 * sealed link in `renewed`, the statements named below, and no other. Nothing of the customer is read beyond R-31-08, so
 * the mail has no name in it. Nothing at the customer or the account changes (R-31-06), also not the date of the
 * invitation that staff see.
 */
interface RenewsInvitations
{
    /**
     * The mail `account-invitation` with a fresh link, in the language of the request. No statement. The record id of the
     * mail is the id of the link and its owner is the account, as for the invitation by staff, so the same guard asks
     * before it goes out.
     */
    public function renewed(string $accountId, string $email, string $locale, \DateTimeImmutable $now): RenewedInvitation;

    /**
     * Ends the link before and stores the new one, inside the caller's transaction: one read (the account is still
     * `invited`; its security version) and two writes. The fence of the mail queue keeps an invitation by staff out
     * meanwhile.
     *
     * @throws RegistrationMoved when the account is not `invited` any more; the caller's transaction is lost then
     */
    public function store(RenewedInvitation $invitation): void;

    /** The one write that every other row does less than `store`: for an id that no account has, so nothing changes. */
    public function balance(string $id, \DateTimeImmutable $now): void;
}
