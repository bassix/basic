<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\Lock\Key;
use Symfony\Component\Lock\PersistingStoreInterface;

/**
 * A lock store whose database is down: every save fails (with a canary DSN in the text, which must reach no log), and
 * with `$cleanupFails` the delete fails too, like a connection that is gone for good.
 */
final readonly class BrokenLockStore implements PersistingStoreInterface
{
    public function __construct(private bool $cleanupFails = false)
    {
    }

    public function save(Key $key): void
    {
        throw new \RuntimeException('canary-lock-store-down-dsn mysql://root:hunter2@db.internal/app');
    }

    public function delete(Key $key): void
    {
        if ($this->cleanupFails) {
            throw new \RuntimeException('canary-lock-store-down-dsn mysql://root:hunter2@db.internal/app (cleanup)');
        }
    }

    public function exists(Key $key): bool
    {
        return false;
    }

    public function putOffExpiration(Key $key, float $ttl): void
    {
    }
}
