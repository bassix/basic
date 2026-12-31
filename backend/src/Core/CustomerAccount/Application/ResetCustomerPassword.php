<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Identity\Application\Area\AccountMails;
use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\NewPasswords;
use App\Core\Identity\Application\Area\PasswordResetLinks;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;

/**
 * Check and redemption of a password reset link of the customer area (plan 31, R-31-35, R-31-37, R-31-38; AK-31-15).
 *
 * The check reads and uses nothing up. The redemption looks at the link, then at the password, and hashes it before any
 * lock. Under the customer's lock link and account are read again: the link is open and unexpired, the account active
 * at the security version the link was issued for, the customer not in the trash and still the one that is locked. Then one transaction uses the link,
 * sets the password, which raises the security version and so ends every session, and ends every device and open link
 * of the account. The notice goes to the address of the account; a full mail queue drops it, never the change. A staff
 * account with the same address is another account and is not touched (R-31-03).
 *
 * Every refusal of the link is the same 410 and changes nothing. Nobody is signed in by a link.
 */
final readonly class ResetCustomerPassword
{
    public const string NOTICE = 'password-reset-notice';

    public function __construct(
        private CustomerAccounts $accounts,
        private PasswordResetLinks $links,
        private PasswordResetLinkRule $rule,
        private EndCustomerAccess $access,
        private RegistrationLocks $locks,
        private NewPasswords $passwords,
        private PasswordHasher $hasher,
        private AccountMails $mails,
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
        $noticed = $this->locks->customer($found->account->customerId, fn (): bool => $this->reset($found->account->customerId, $token, $hash));
        $this->securityLogger->info('Customer password reset.', ['event' => 'customer_password_reset', 'result' => 'success', 'accountId' => $link->accountId]);

        if (!$noticed) {
            $this->securityLogger->warning('Password reset notice not queued: the mail queue is full.', ['event' => 'customer_password_reset_notice', 'result' => 'queue_full', 'accountId' => $link->accountId]);
        }
    }

    /** @throws Rejected 410 `link_invalid`, 429 or 503 of the check window */
    public function check(string $client, #[\SensitiveParameter] mixed $token): void
    {
        $this->links->admitCheck($client);
        $this->live($token);
    }

    /** @return bool whether the notice was queued */
    private function reset(CustomerId $customer, #[\SensitiveParameter] mixed $token, #[\SensitiveParameter] string $passwordHash): bool
    {
        [$link, $holder] = $this->live($token);

        if (!$holder->account->belongsTo($customer)) {
            throw $this->refused('changed', $link->accountId);
        }
        $now = $this->clock->now();
        $mail = $this->mails->to($link->accountId, $holder->email, $holder->account->displayName, $holder->locale, self::NOTICE, $link->id);

        try {
            return $this->mails->within(function () use ($link, $passwordHash, $now, $mail): bool {
                if (!$this->links->consume($link, $now) || null === $this->accounts->changePassword($link->accountId, $link->securityVersion, $passwordHash)) {
                    throw new AccountMoved();
                }
                $this->access->endAccount($link->accountId);

                if (!$this->mails->fits($mail)) {
                    return false;
                }
                $this->mails->dispatch($mail);

                return true;
            });
        } catch (AccountMoved) {
            // A compare and set refused a write in spite of the lock. The transaction is gone and nothing changed.
            throw $this->refused('conflict', $link->accountId);
        }
    }

    /**
     * The link of a token that could be redeemed at this moment, with its account.
     *
     * @return array{AreaLink, CustomerCredentials}
     */
    private function live(#[\SensitiveParameter] mixed $token): array
    {
        $now = $this->clock->now();
        $link = $this->links->find($token, $now);

        if (!$link instanceof AreaLink) {
            throw $this->refused('unknown', null);
        }
        // One rule for the check, the redemption and the guard of the waiting mail.
        [$reason, $holder] = $this->rule->judge($link, $now);

        return null === $reason && $holder instanceof CustomerCredentials ? [$link, $holder] : throw $this->refused($reason ?? 'account', $link->accountId);
    }

    private function refused(string $reason, ?string $accountId): Rejected
    {
        $this->securityLogger->info('Customer password reset link refused.', ['event' => 'customer_password_reset', 'result' => 'failure', 'reason' => $reason, 'accountId' => $accountId ?? 'unknown']);

        return new Rejected(Rejection::LinkInvalid);
    }
}
