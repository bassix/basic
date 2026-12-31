<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\AccountMails;
use App\Core\Identity\Application\Area\NewPasswords;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\Rejected;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * A customer sets a new password with the current one (plan 31, section 6.1). The new password passes Identity's
 * policy first, then the current one is checked on the sign-in windows of the account (L-STEPUP). The change raises
 * the security version, removes every device of the account but the one of the caller's session and ends every open
 * link in one transaction, so every other session, every "stay signed in", the caller's own among them, and every link
 * in a mail ends. The caller's device moves to the new version in a statement that also decides whether it is still
 * there; the answer names the version this write produced and whether the device went along, and the account is not
 * read again after the lock (R-31-39). The notice goes to the account's address; a full mail queue drops the notice,
 * never the change.
 */
final readonly class ChangeCustomerPassword
{
    public const string NOTICE = 'password-changed';

    public function __construct(
        private CustomerAccounts $accounts,
        private ConfirmCustomerPassword $confirm,
        private NewPasswords $policy,
        private PasswordHasher $hasher,
        private EndCustomerAccess $access,
        private AccountMails $mails,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
    ) {
    }

    /**
     * @param ?string $deviceId the device of the session that asks, which stays signed in while it is still there
     *
     * @throws Rejected 422 for either password, 429 or 503 of the sign-in windows, 503 without the leak check
     */
    public function __invoke(
        string $accountId,
        int $securityVersion,
        #[\SensitiveParameter]
        mixed $current,
        #[\SensitiveParameter]
        mixed $new,
        string $client,
        ?string $deviceId = null,
    ): AccountChange {
        $plain = ($this->policy)('newPassword', $new);
        $refused = ConfirmCustomerPassword::refused('currentPassword');
        $account = $this->accounts->find($accountId) ?? throw $refused;
        $lock = $this->locks->createLock(CustomerSignIn::lockKey($account->customerId));
        $lock->acquire(true);

        try {
            $holder = $this->confirm->held($account->customerId, $accountId, $securityVersion, $current, $client, 'currentPassword');
            $hash = $this->hasher->hash($plain);
            $mail = $this->mails->to($accountId, $holder->email, $holder->account->displayName, $holder->locale, self::NOTICE, Uuid::v7()->toRfc4122());
            [$change, $noticed] = $this->mails->within(function () use ($holder, $securityVersion, $hash, $mail, $refused, $deviceId): array {
                $account = $holder->account;
                $version = $this->accounts->changePassword($account->id, $securityVersion, $hash) ?? throw $refused;
                $change = new AccountChange($account->at($version), $this->access->endAccountKeeping($account->id, $deviceId, $securityVersion, $version));

                if (!$this->mails->fits($mail)) {
                    return [$change, false];
                }
                $this->mails->dispatch($mail);

                return [$change, true];
            });
        } finally {
            $lock->release();
        }
        $this->securityLogger->info('Customer password changed.', ['event' => 'customer_password_changed', 'result' => 'success', 'accountId' => $accountId]);

        if (!$noticed) {
            $this->securityLogger->warning('Password notice not queued: the mail queue is full.', ['event' => 'customer_password_notice', 'result' => 'queue_full', 'accountId' => $accountId]);
        }

        return $change;
    }
}
