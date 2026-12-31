<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\StorageLocks;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\Lock\SharedLockInterface;

/**
 * Every account security-version change stores the account and ends its devices in the same transaction. The session
 * that made the change itself may go on: its device moves to the new version in that transaction, if it still exists.
 */
final readonly class SaveAccessChange
{
    public function __construct(
        private Users $users,
        private SignedInDevices $devices,
        private Transaction $transaction,
        private AccountComments $comments,
        private Clock $clock,
        private StorageLocks $storage,
    ) {
    }

    public function deliveryLock(string $id): SharedLockInterface
    {
        return $this->storage->lock('access-' . hash('sha256', strtolower($id)));
    }

    public function save(User $user): void
    {
        $this->saveKeeping($user, null, $user->securityVersion());
    }

    /**
     * @param ?string $deviceId the device of the session that asked for the change, null when no session goes on
     * @param int     $from     the security version the account had before the change
     *
     * @return bool whether that device stands for the new version now; every other device of the account is gone
     */
    public function saveKeeping(User $user, ?string $deviceId, int $from): bool
    {
        return $this->transaction->runWriting(function () use ($user, $deviceId, $from): bool {
            $this->excludeDelivery($user);
            $this->users->save($user);
            $now = $this->clock->now()->getTimestamp();
            $kept = null !== $deviceId && $this->devices->keep($deviceId, $user->id, $from, $user->securityVersion(), $now, $now + SignedInDevices::SESSION_LIFETIME);
            $this->devices->removeFor($user->id, $kept ? $deviceId : null);

            return $kept;
        });
    }

    public function remove(User $user): void
    {
        $this->transaction->runWriting(function () use ($user): void {
            $this->excludeDelivery($user);
            $this->devices->removeFor($user->id);
            $this->comments->forget($user->id);
            $this->users->remove($user);
        });
    }

    private function excludeDelivery(User $user): void
    {
        // The account lease may have expired during SMTP. Never wait for network I/O inside a transaction.
        $lock = $this->deliveryLock($user->id);

        if (!$lock->acquireRead()) {
            throw new Rejected(Rejection::StorageBusy);
        }

        // Nested saves join the outer commit. On rollback the discarded callback drops the auto-releasing lock.
        $this->transaction->afterCommit($lock->release(...));
    }
}
