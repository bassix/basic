<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\OwnProfile;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/**
 * The locks of every write on a registration (plan 31, 8.1), always in this order: the address, which staff and the
 * e-mail change take too, then the registration, then the customer whose person holds the address. Whoever holds the
 * address lock decides about an address alone. A person has no lock: every write to one counts at the customer
 * (R-31-121).
 */
final readonly class RegistrationLocks
{
    public function __construct(
        private OwnProfile $profile,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
    ) {
    }

    /**
     * @template T
     *
     * @param \Closure(): T $work
     *
     * @return T
     */
    public function address(string $email, \Closure $work): mixed
    {
        return $this->held($this->profile->addressLockKey($email), $work);
    }

    /**
     * @template T
     *
     * @param \Closure(): T $work
     *
     * @return T
     */
    public function registration(string $id, \Closure $work): mixed
    {
        return $this->held('registration-' . $id, $work);
    }

    /**
     * @template T
     *
     * @param ?CustomerId   $customer null when nobody holds the address
     * @param \Closure(): T $work
     *
     * @return T
     */
    public function customer(?CustomerId $customer, \Closure $work): mixed
    {
        return $customer instanceof CustomerId ? $this->held(CustomerSignIn::lockKey($customer), $work) : $work();
    }

    /**
     * @template T
     *
     * @param \Closure(): T $work
     *
     * @return T
     */
    private function held(string $key, \Closure $work): mixed
    {
        $lock = $this->locks->createLock($key);
        $lock->acquire(true);

        try {
            return $work();
        } finally {
            $lock->release();
        }
    }
}
