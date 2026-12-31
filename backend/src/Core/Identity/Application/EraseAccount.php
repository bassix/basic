<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Shared\Application\Clock;

/**
 * Called under the account lock in the deletion transaction: `record` first, `forget` once the account and its links are
 * gone, because each of them is a reason to know an address (#2848).
 */
final readonly class EraseAccount
{
    public function __construct(
        private AccountErasureLedger $ledger,
        private ForgetMailRecords $mails,
        private Clock $clock,
        private AccountSessions $sessions,
        private ResetMailErasures $resetMails,
    ) {
    }

    /** @param string $address the one the account had */
    public function forget(string $id, string $address): void
    {
        $this->forgetMails($id, $address);
        $this->sessions->removeFor($id);
    }

    /** A failed append leaves all database rows intact. A rolled-back deletion remains a replay obligation. */
    public function record(string $id, ?int $wait = null, bool $staff = false): void
    {
        $this->ledger->record($id, $this->clock->now(), $wait, $staff);
    }

    /**
     * The mails with this owner and the neutral notices a private record ties to it. A block of an address that nobody
     * has a reason to know any more loses the name.
     *
     * @param ?string $address  one that the record had, also when none of its mails says so any more
     * @param bool    $filesNow whether the caller waits for the mail files, see ForgetMailRecords
     */
    public function forgetMails(string $id, ?string $address = null, bool $filesNow = true): void
    {
        $this->mails->forgetAccount($id, $filesNow);
        $this->resetMails->forgetFor($id, $filesNow);
        $this->mails->forgetAddressesWithoutReason(null === $address ? [] : [$address]);
    }
}
