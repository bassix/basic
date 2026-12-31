<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use App\Core\Shared\Domain\TreePosition;

interface TreeStore
{
    /** Lock before the consumer transaction. A transfer declares both trees up front. Nested calls cannot extend the lock set.
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T */
    public function run(string $key, callable $work, ?string $destination = null): mixed;

    /** @return list<string> */
    public function keys(): array;

    /** @return list<TreePosition> */
    public function nodes(string $key): array;

    /** Batched root snapshots, without a query per root or node.
     * @param list<string> $keys
     *
     * @return array<string, list<TreePosition>> */
    public function forests(array $keys): array;

    /** @param list<TreePosition> $nodes */
    public function save(string $key, array $nodes): void;

    /** One query, including the anchor; an unknown anchor returns an empty list.
     * @return list<TreePosition> */
    public function subtree(string $key, string $id): array;

    /** One query, root first; an unknown anchor returns an empty list.
     * @return list<TreePosition> */
    public function ancestors(string $key, string $id, bool $includeSelf): array;
}
