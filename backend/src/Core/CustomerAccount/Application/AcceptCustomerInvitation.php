<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\ConfirmedMailbox;
use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\InvitationLinks;
use App\Core\Identity\Application\Area\NewPasswords;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;

/**
 * Check and acceptance of an invitation (plan 31, R-31-35, R-31-37, R-31-38, R-31-100).
 *
 * The check reads and uses nothing up. The acceptance looks at the link, then at the password, and hashes it before any
 * lock. Under the locks of the address and the customer everything is read again: the link is open and unexpired, the
 * account is `invited` at the security version the link was issued for, the customer is not in the trash and the mode
 * is not `off`. Then one transaction uses the link, sets the password, makes the account `active` and marks the
 * mailbox as proven while the person is still the only one. What staff did not share stays hidden.
 *
 * Every refusal of the link is the same 410 and changes nothing. Nobody is signed in by a link.
 */
final readonly class AcceptCustomerInvitation
{
    public function __construct(
        private CustomerAccounts $accounts,
        private ConfirmedMailbox $mailbox,
        private InvitationLinks $links,
        private InvitationLinkRule $rule,
        private RegistrationLocks $locks,
        private NewPasswords $passwords,
        private PasswordHasher $hasher,
        private Transaction $transaction,
        private Clock $clock,
        private LoggerInterface $securityLogger,
    ) {
    }

    /** @throws Rejected 410 `link_invalid`, 422 for the password, 429 or 503 */
    public function __invoke(string $client, #[\SensitiveParameter] mixed $token, #[\SensitiveParameter] mixed $password): void
    {
        $this->links->admitRedemption($client);
        [$link, $found] = $this->live($token);
        $hash = $this->hasher->hash(($this->passwords)('password', $password));
        $this->locks->address($found->email, fn () => $this->locks->customer($found->customerId, fn () => $this->accept($found, $token, $hash)));
        $this->securityLogger->info('Customer invitation accepted.', ['event' => 'customer_invitation_accepted', 'result' => 'success', 'accountId' => $link->accountId]);
    }

    /** @throws Rejected 410 `link_invalid`, 429 or 503 of the check window */
    public function check(string $client, #[\SensitiveParameter] mixed $token): void
    {
        $this->links->admitCheck($client);
        $this->live($token);
    }

    /** Under the locks: nothing that was read before them counts any more. */
    private function accept(AccountHolder $found, #[\SensitiveParameter] mixed $token, #[\SensitiveParameter] string $passwordHash): void
    {
        [$link, $holder] = $this->live($token);

        if ([$holder->personId->value, $holder->customerId->value, $holder->email] !== [$found->personId->value, $found->customerId->value, $found->email]) {
            throw $this->refused('changed', $link->accountId);
        }
        $now = $this->clock->now();

        try {
            $this->transaction->runWriting(function () use ($link, $holder, $passwordHash, $now): void {
                $accepted = $this->links->consume($link, $now)
                    && $this->accounts->activate($link->accountId, $link->securityVersion, $passwordHash, $now)
                    && $this->mailbox->prove($holder->personId);

                if (!$accepted) {
                    throw new AccountMoved();
                }
            });
        } catch (AccountMoved) {
            // A compare and set refused a write in spite of the locks. The transaction is gone and nothing changed.
            throw $this->refused('conflict', $link->accountId);
        }
    }

    /**
     * The link of a token that could be accepted at this moment, with its account and person.
     *
     * @return array{AreaLink, AccountHolder}
     */
    private function live(#[\SensitiveParameter] mixed $token): array
    {
        $now = $this->clock->now();
        $link = $this->links->find($token, $now);

        if (!$link instanceof AreaLink) {
            throw $this->refused('unknown', null);
        }
        // One rule for the check, the acceptance and the guard of the waiting mail.
        [$reason, $holder] = $this->rule->judge($link, $now);

        return null === $reason && $holder instanceof AccountHolder ? [$link, $holder] : throw $this->refused($reason ?? 'account', $link->accountId);
    }

    private function refused(string $reason, ?string $accountId): Rejected
    {
        $this->securityLogger->info('Customer invitation link refused.', ['event' => 'customer_invitation_accepted', 'result' => 'failure', 'reason' => $reason, 'accountId' => $accountId ?? 'unknown']);

        return new Rejected(Rejection::LinkInvalid);
    }
}
