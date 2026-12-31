<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/**
 * Local retention boundary; external recipients and already sent mailbox copies cannot be recalled.
 *
 * The rows are erased in the caller's transaction, and a durable job names each file. `$filesNow` deletes the files
 * right after the commit, which waits for the lease of the mail volume and fails the caller when it times out. Without
 * it the job that runs every minute deletes them: for a request of a visitor, who must not wait for a backup.
 *
 * A block of an address loses the name when nobody has a reason to know the address any more, and never before (#2848):
 * a subscriber, a customer or an account can have it too. So whoever takes a person or an address away removes the record
 * and everything else that holds the address, such as an open link, first. Then the mails go and the address is asked about.
 */
interface ForgetMailRecords
{
    /** Finish all committed mail file deletions during restore, even when their source rows are gone. */
    public function finishPendingErasures(): void;

    /** Forget every account-owned mail, including queued mail and mail to old sign-in addresses. */
    public function forgetAccount(string $accountId, bool $filesNow = true): void;

    /**
     * Takes those of these addresses out of their blocks that nobody has a reason to know any more (`NameBlockedAddresses`).
     * An active block goes on working with a keyed hash of the address, the history of a lifted one is removed.
     *
     * @param list<string> $addresses
     */
    public function forgetAddressesWithoutReason(array $addresses): void;

    /**
     * @param list<string> $recordIds
     * @param bool         $keepRecipient for a mail about the person to somebody else: the emptied entry goes on saying whom it was for
     */
    public function forget(string $occasion, array $recordIds, bool $keepRecipient = false, bool $filesNow = true): void;
}
