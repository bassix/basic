<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Identity\Application\Area\AccountDevices;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/**
 * The signed-in person ends devices of the account. Under the lock of the customer, the one a new password and the end of all
 * sessions take: a request that waited while its own session ended must not sign the holder out of the devices of today.
 */
final readonly class EndOwnDevices
{
    public function __construct(
        private AccountDevices $devices,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
    ) {
    }

    /**
     * Every device but the one of this session.
     *
     * @param \Closure(): void $stillSignedIn throws when the session has ended
     */
    public function others(CustomerId $customer, string $accountId, string $current, \Closure $stillSignedIn): void
    {
        $this->locked($customer, function () use ($accountId, $current, $stillSignedIn): void {
            $stillSignedIn();
            $this->devices->endAll($accountId, $current);
        });
    }

    /**
     * @param \Closure(): void $stillSignedIn as above
     *
     * @return bool false when the account has no such device
     */
    public function one(CustomerId $customer, string $accountId, string $device, \Closure $stillSignedIn): bool
    {
        $found = false;
        $this->locked($customer, function () use ($accountId, $device, $stillSignedIn, &$found): void {
            $stillSignedIn();
            $found = $this->devices->has($device, $accountId);

            if ($found) {
                $this->devices->end($device, $accountId);
            }
        });

        return $found;
    }

    private function locked(CustomerId $customer, \Closure $work): void
    {
        $lock = $this->locks->createLock(CustomerSignIn::lockKey($customer));
        $lock->acquire(true);

        try {
            $work();
        } finally {
            $lock->release();
        }
    }
}
