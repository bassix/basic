<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Uid\Uuid;

/** Closing uses the existing trash and revocation boundary; it never erases an account or its mail history. */
final readonly class CloseOwnAccount
{
    public function __construct(
        private LiveOwnAccount $accounts,
        private VerifyAccountPassword $verify,
        private SaveAccessChange $access,
        private Users $users,
        private SignedInDevices $devices,
        private Invitations $links,
        private PasswordResetRequests $resets,
        private StaffMails $mails,
        private MailAdmission $admission,
        private Transaction $transaction,
        private Clock $clock,
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
        private AccountRecordSet $records,
    ) {
    }

    public function __invoke(
        string $id,
        #[\SensitiveParameter]
        mixed $password,
        string $client,
        string $entry,
        int $version,
        ?string $currentDevice = null,
    ): void {
        $lock = $this->locks->createLock(AcceptInvitation::lockKey($id));
        $lock->acquire(true);

        try {
            $user = $this->accounts->get($id, $entry, $version, 'account');

            if (!\in_array(Profile::Customer, $user->profiles(), true)) {
                throw new AccessDeniedException();
            }

            if (!($this->verify)($user, $password, $client, $entry)) {
                throw PasswordPolicy::violation('password', 'invalid');
            }
            $staff = array_any($user->profiles(), static fn (Profile $profile): bool => Profile::Customer !== $profile);
            $now = $this->clock->now();
            $mail = $this->mails->to($user, 'account-closed', Uuid::v7()->toRfc4122(), [
                'closedAt'           => $this->mails->accountDate($now),
                'customerAccessOnly' => $staff ? '1' : '0',
            ]);
            $this->transaction->runWriting(function () use ($user, $staff, $now, $mail, $currentDevice): void {
                $this->records->erase($user->id);

                if ($staff) {
                    $user->closeCustomerProfile();
                    $this->users->save($user);
                    $this->devices->removeForEntry($user->id, 'account');

                    if (null !== $currentDevice) {
                        $this->devices->remove($currentDevice, $user->id);
                    }
                } else {
                    $user->trash();
                    $this->access->save($user);
                }

                foreach ($this->links->openFor($user->id) as $link) {
                    $link->revoke($now);
                    $this->links->save($link);
                }

                $this->resets->invalidateFor($user->id, $now);
                $this->transaction->afterCommit(function () use ($mail, $user): void {
                    $this->queueNotice($mail, $user->id);
                });
            });
        } catch (\Throwable $failure) {
            $this->audit($id, 'failure');

            throw $failure;
        } finally {
            $lock->release();
        }
        $this->audit($id, 'success');
    }

    private function queueNotice(NotificationRequest $mail, string $id): void
    {
        try {
            $queued = $this->admission->within(function () use ($mail): bool {
                if (!$this->admission->fits([$mail])) {
                    return false;
                }
                $this->admission->dispatch([$mail]);

                return true;
            });

            if ($queued) {
                return;
            }
        } catch (\Throwable) {
            // The close committed: a failed notice must not tell the person their account is still open.
        }
        $this->securityLogger->warning('Account close notice unavailable.', [
            'event'   => 'account_closed_notice',
            'result'  => 'failure',
            'userId'  => $id,
            'actorId' => $id,
        ]);
    }

    private function audit(string $id, string $result): void
    {
        $this->securityLogger->info('Customer access closed.', [
            'event'   => 'account_closed',
            'result'  => $result,
            'userId'  => $id,
            'actorId' => $id,
        ]);
    }
}
