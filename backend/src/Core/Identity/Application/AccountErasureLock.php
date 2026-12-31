<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use Symfony\Component\Lock\LockFactory;

/** Address before account, as in RequestEmailChange and ConfirmEmailChange; never wait for an address under an account lock. */
final readonly class AccountErasureLock
{
    public function __construct(private Users $users, private ClientKey $keys, private LockFactory $locks)
    {
    }

    /** @param \Closure(?User): void $erase */
    public function within(string $id, \Closure $erase): void
    {
        while (true) {
            $address = $this->users->byId($id)?->email()->value;
            $addressLock = null === $address ? null : $this->locks->createLock('register-' . $this->keys->emailKey($address));
            $addressLock?->acquire(true);
            $accountLock = $this->locks->createLock(AcceptInvitation::lockKey($id));

            try {
                $accountLock->acquire(true);
                $user = $this->users->byId($id);

                // Replay may meet an active account whose address changed while these locks were being acquired.
                if ($user?->email()->value !== $address) {
                    continue;
                }
                $erase($user);

                return;
            } finally {
                $accountLock->release();
                $addressLock?->release();
            }
        }
    }
}
