<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\User;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * A signed-in account changes its own password (R-32-33): the new one passes the password policy first (lengths
 * before any hashing, then the leaked-password check), then the current one is verified once. In one transaction the
 * new hash is stored under the account lock `user-<id>` (the one of AcceptInvitation and ResetPassword), the security version goes up by one (every session of the account ends, R-32-30) and the neutral
 * notice `password-changed` is queued to the account's address in its language, without password, token or link.
 * Current-password verification spends the session entry's sign-in budget through VerifyAccountPassword.
 */
final readonly class ChangeOwnPassword
{
    public const string NOTICE = 'password-changed';

    public function __construct(
        private Users $users,
        private PasswordHasher $hasher,
        private PasswordPolicy $policy,
        private MailAdmission $admission,
        private StaffMails $staffMails,
        private PermissionCatalog $catalog,
        private LoggerInterface $securityLogger,
        private LockFactory $locks,
        private SaveAccessChange $accessChanges,
        private VerifyAccountPassword $verify,
    ) {
    }

    /**
     * @param ?string $deviceId the device of the session that asks; it alone may go on
     *
     * @return AccessChange the account at the security version this change wrote, and whether that device was kept
     *
     * @throws \App\Core\Shared\Application\Rejected 422 with the violated field, or `password_check_unavailable`
     */
    public function __invoke(
        string $userId,
        #[\SensitiveParameter]
        mixed $currentPassword,
        #[\SensitiveParameter]
        mixed $newPassword,
        string $client = 'unknown',
        string $entry = 'admin',
        ?int $version = null,
        ?string $deviceId = null,
    ): AccessChange {
        $new = ($this->policy)('newPassword', $newPassword);
        // One change per account at a time (R-32-30): the stored row is read, verified and written under the lock, so a
        // parallel change that won finds a new hash and a raised version here and fails the current-password check.
        $lock = $this->locks->createLock(AcceptInvitation::lockKey($userId));
        $lock->acquire(true);

        try {
            $user = new LiveOwnAccount($this->users, $this->catalog)->get($userId, $entry, $version);

            if (!($this->verify)($user, $currentPassword, $client, $entry)) {
                $this->securityLogger->info('Account password change refused.', [
                    'event'   => 'password_changed',
                    'result'  => 'failure',
                    'reason'  => 'wrong_password',
                    'actorId' => $userId,
                    'userId'  => $userId,
                ]);

                throw PasswordPolicy::violation('currentPassword', 'invalid');
            }

            // Hashed before the admission lock, which every mail producer shares, is taken.
            $from = $user->securityVersion();
            $user->changePassword($this->hasher->hash($new));
            $kept = false;
            $noticed = $this->admission->within(function () use ($user, $deviceId, $from, &$kept): bool {
                $kept = $this->accessChanges->saveKeeping($user, $deviceId, $from);
                $notice = [$this->staffMails->to($user, self::NOTICE, Uuid::v7()->toRfc4122())];

                // A full queue must not cost the change itself (R-95-18): the password commits, the notice is left out.
                if (!$this->admission->fits($notice)) {
                    return false;
                }
                $this->admission->dispatch($notice);

                return true;
            });
        } finally {
            $lock->release();
        }
        $this->securityLogger->info('Staff password changed.', ['event' => 'password_changed', 'result' => 'success', 'actorId' => $userId, 'userId' => $userId]);

        if (!$noticed) {
            $this->securityLogger->warning('Password change notice not queued: the mail queue is full.', ['event' => 'password_changed_notice', 'result' => 'queue_full', 'userId' => $userId]);
        }

        return new AccessChange(Account::of($user, $this->catalog), $kept);
    }

}
