<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\Lock\Key;
use Symfony\Component\Lock\PersistingStoreInterface;
use Symfony\Component\Lock\Store\InMemoryStore;

/** An in-memory lock store that runs a competing change the moment the given resource is locked, as if another process had held the lock just before. */
final class InterferingLockStore implements PersistingStoreInterface
{
    public int $acquired = 0;

    private readonly InMemoryStore $store;

    public function __construct(private readonly string $resource, private readonly \Closure $competitor)
    {
        $this->store = new InMemoryStore();
    }

    #[\Override]
    public function save(Key $key): void
    {
        $this->store->save($key);

        if ($this->resource === (string) $key) {
            ++$this->acquired;
            ($this->competitor)();
        }
    }

    #[\Override]
    public function delete(Key $key): void
    {
        $this->store->delete($key);
    }

    #[\Override]
    public function exists(Key $key): bool
    {
        return $this->store->exists($key);
    }

    #[\Override]
    public function putOffExpiration(Key $key, float $ttl): void
    {
        $this->store->putOffExpiration($key, $ttl);
    }
}
