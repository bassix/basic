<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\Lock\BlockingStoreInterface;
use Symfony\Component\Lock\Exception\LockConflictedException;
use Symfony\Component\Lock\Key;
use Symfony\Component\Lock\Store\InMemoryStore;

/** Cooperatively schedules competing application calls without polling or wall-clock timing. */
final class FiberLockStore implements BlockingStoreInterface
{
    public ?string $pauseAt = null;
    public ?string $pauseBeforeAt = null;
    private readonly InMemoryStore $store;

    public function __construct()
    {
        $this->store = new InMemoryStore();
    }

    public function save(Key $key): void
    {
        if ($this->pauseBeforeAt === (string) $key) {
            $this->pauseBeforeAt = null;
            \Fiber::suspend('paused');
        }
        $this->store->save($key);

        if ($this->pauseAt === (string) $key) {
            $this->pauseAt = null;
            \Fiber::suspend('paused');
        }
    }

    public function waitAndSave(Key $key): void
    {
        try {
            $this->save($key);
        } catch (LockConflictedException) {
            \Fiber::suspend('waiting');
            $this->save($key);
        }
    }

    public function delete(Key $key): void
    {
        $this->store->delete($key);
    }

    public function exists(Key $key): bool
    {
        return $this->store->exists($key);
    }

    public function putOffExpiration(Key $key, float $ttl): void
    {
        $this->store->putOffExpiration($key, $ttl);
    }
}
