<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use App\Core\Shared\Domain\TreeRoot;

interface TreeRootStore
{
    /** @return list<TreeRoot> */
    public function roots(string $consumer): array;
    public function find(string $key): ?TreeRoot;
    public function revision(string $consumer): int;
    public function treeRevision(string $key): int;

    /** Catalog lock precedes the optional structural lock; metadata and CAS commit in that same transaction.
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T */
    public function run(string $consumer, int $expected, ?string $key, callable $work): mixed;
    public function save(TreeRoot $root): void;
    public function remove(string $key): void;
}
