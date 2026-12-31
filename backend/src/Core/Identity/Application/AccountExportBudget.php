<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Shared\Application\AntiSpam\BudgetWindow;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\RateLimiter\Storage\StorageInterface;

/** The export allowance belongs to the account, so neither another client nor query parameters bypass it. */
final readonly class AccountExportBudget
{
    public const int LIMIT = 5;
    public const int INTERVAL = 3600;

    public function __construct(private StorageInterface $storage, private LockFactory $locks, private Clock $clock)
    {
    }

    public function admit(string $id): void
    {
        $key = 'account-export-' . $id;

        try {
            $lock = $this->locks->createLock($key);
            $lock->acquire(true);

            try {
                $state = $this->storage->fetch($key);
                $window = $state instanceof BudgetWindow ? $state : new BudgetWindow($key);
                $wait = $window->reserve($this->clock->now()->getTimestamp(), self::LIMIT, self::INTERVAL);
                $this->storage->save($window);
            } finally {
                $lock->release();
            }
        } catch (\Throwable) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        if ($wait > 0) {
            throw new Rejected(Rejection::RateLimited, $wait);
        }
    }
}
