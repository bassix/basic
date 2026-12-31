<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\ClosedProfile;
use App\Core\Customers\Application\Person\OwnProfile;
use App\Core\Identity\Application\Area\AccountMails;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * Somebody closes their account (plan 31, 8.2; R-31-101, R-31-102, R-31-127). The password is checked on the sign-in
 * windows of the account under the customer's lock. A failure anywhere takes all of it back.
 *
 * A private customer goes to the trash with it: one transaction erases the addresses they see, moves the customer to the trash,
 * which raises the security version and so ends every session, removes every device and revokes every open link. The
 * account keeps its state and its password: staff may restore the customer, and nothing that ended here comes back with
 * that (R-31-58).
 *
 * A person of a company loses the account with its sessions, devices, links and mails, and nothing else: the person, the
 * company, its book and the accounts of the colleagues stay.
 *
 * The confirmation goes to the address of the account; a full mail queue drops the mail, never the closing.
 */
final readonly class CloseCustomerAccount
{
    public const string NOTICE = 'account-closed';

    public function __construct(
        private CustomerAccounts $accounts,
        private ConfirmCustomerPassword $confirm,
        private OwnProfile $profile,
        private EndCustomerAccess $access,
        private CustomerAccountSection $records,
        private AccountMails $mails,
        private Clock $clock,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
    ) {
    }

    /** @throws Rejected 422 for the password, 429 or 503 of the sign-in windows, 409 when the customer changed meanwhile */
    public function __invoke(string $accountId, int $securityVersion, #[\SensitiveParameter] mixed $password, string $client): void
    {
        $account = $this->accounts->find($accountId) ?? throw ConfirmCustomerPassword::refused('password');
        $lock = $this->locks->createLock(CustomerSignIn::lockKey($account->customerId));
        $lock->acquire(true);

        try {
            $noticed = $this->close($this->confirm->held($account->customerId, $accountId, $securityVersion, $password, $client));
        } catch (\Throwable $failure) {
            $this->audit($accountId, 'failure');

            throw $failure;
        } finally {
            $lock->release();
        }
        $this->audit($accountId, 'success');

        if (!$noticed) {
            $this->securityLogger->warning('Closing notice not queued: the mail queue is full.', ['event' => 'customer_account_closed_notice', 'result' => 'queue_full', 'accountId' => $accountId]);
        }
    }

    /** @return bool whether the confirmation was queued */
    private function close(CustomerCredentials $holder): bool
    {
        $now = $this->clock->now();
        $account = $holder->account;

        return $this->mails->within(function () use ($holder, $account, $now): bool {
            // Thrown inside, so the address book comes back with the transaction.
            $closed = $this->profile->close($account->personId) ?? throw new Rejected(Rejection::VersionConflict);

            if (ClosedProfile::Person === $closed) {
                if (!$this->accounts->remove($account->id, $account->securityVersion)) {
                    throw new Rejected(Rejection::VersionConflict);
                }
                $this->records->eraseAccount($account->id, filesNow: false);
            } else {
                $this->access->endAccount($account->id);
            }
            // Where the account is gone, the mail belongs to the person, so that an erasure finds it (R-31-124).
            $owner = ClosedProfile::Person === $closed ? $account->personId->value : $account->id;
            $mail = $this->mails->to($owner, $holder->email, $account->displayName, $holder->locale, self::NOTICE, Uuid::v7()->toRfc4122(), [
                'closedAt'           => $this->mails->date($now),
                'customerAccessOnly' => '0',
            ]);

            if (!$this->mails->fits($mail)) {
                return false;
            }
            $this->mails->dispatch($mail);

            return true;
        });
    }

    private function audit(string $accountId, string $result): void
    {
        $this->securityLogger->info('Customer account closed.', ['event' => 'customer_account_closed', 'result' => $result, 'accountId' => $accountId]);
    }
}
