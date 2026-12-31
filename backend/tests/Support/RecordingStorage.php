<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\RateLimiter\LimiterStateInterface;
use Symfony\Component\RateLimiter\Storage\InMemoryStorage;
use Symfony\Component\RateLimiter\Storage\StorageInterface;

/** In-memory limiter storage that remembers the ids of every state it was asked to save. */
final class RecordingStorage implements StorageInterface
{
    /** @var list<string> */
    public array $ids = [];

    private readonly InMemoryStorage $inner;

    public function __construct()
    {
        $this->inner = new InMemoryStorage();
    }

    #[\Override]
    public function save(LimiterStateInterface $limiterState): void
    {
        $this->ids[] = $limiterState->getId();
        $this->inner->save($limiterState);
    }

    #[\Override]
    public function fetch(string $limiterStateId): ?LimiterStateInterface
    {
        return $this->inner->fetch($limiterStateId);
    }

    #[\Override]
    public function delete(string $limiterStateId): void
    {
        $this->inner->delete($limiterStateId);
    }
}
