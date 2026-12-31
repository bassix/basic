<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\ManagedPage;

interface PageStore
{
    /** @return list<ManagedPage> */
    public function all(): array;
    public function get(string $id): ?ManagedPage;
    public function save(ManagedPage $page): void;
    public function remove(string $id): void;

    /** Fence this route scope inside the existing write transaction before any mutation. */
    public function fence(): void;

    /** Cross-root coordination precedes the existing transaction; fence() makes its commit safe without the lease.
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T */
    public function run(callable $work): mixed;
}
