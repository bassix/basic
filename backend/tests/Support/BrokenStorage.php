<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\RateLimiter\LimiterStateInterface;
use Symfony\Component\RateLimiter\Storage\StorageInterface;

/**
 * A limiter storage that is down. `reads` fails every read but accepts writes (what a cache adapter would hide as a
 * miss); `writes` reads as empty but refuses every write.
 */
final readonly class BrokenStorage implements StorageInterface
{
    public const string READS = 'reads';

    public const string WRITES = 'writes';

    public function __construct(private string $mode = self::READS)
    {
    }

    #[\Override]
    public function save(LimiterStateInterface $limiterState): void
    {
        if (self::WRITES === $this->mode) {
            throw new \RuntimeException('canary-storage-down-dsn mysql://root:hunter2@db.internal/app');
        }
    }

    #[\Override]
    public function fetch(string $limiterStateId): ?LimiterStateInterface
    {
        return self::READS === $this->mode ? throw new \RuntimeException('canary-storage-down-dsn mysql://root:hunter2@db.internal/app') : null;
    }

    #[\Override]
    public function delete(string $limiterStateId): void
    {
    }
}
