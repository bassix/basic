<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Shared\Domain\TreeStructure;
use Symfony\Component\Uid\Uuid;

/** Shared module API. Consumers own authorization, confirmation and content in the same transaction. */
final readonly class Trees
{
    public function __construct(private TreeStore $store)
    {
    }

    /** Wrap the WHOLE consumer transaction here, before opening any other transaction.
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T */
    public function run(string $key, callable $work, ?string $destination = null): mixed
    {
        $this->key($key);

        if (null !== $destination) {
            $this->key($destination);
        }

        return $this->store->run($key, $work, $destination);
    }

    public function insertChild(string $key, string $id, ?string $parentId = null, ?string $beforeId = null): void
    {
        $this->ids($id, $parentId, $beforeId);
        $this->change($key, static fn (TreeStructure $tree) => $tree->insert($id, $parentId, $beforeId));
    }

    public function insertSibling(string $key, string $id, string $siblingId, bool $before = false): void
    {
        $this->ids($id, $siblingId);
        $this->change($key, static fn (TreeStructure $tree) => $tree->insertSibling($id, $siblingId, $before));
    }

    public function moveSubtree(string $key, string $id, ?string $parentId, ?string $beforeId = null): void
    {
        $this->ids($id, $parentId, $beforeId);
        $this->change($key, static fn (TreeStructure $tree) => $tree->move($id, $parentId, $beforeId));
    }

    /** @param list<string> $ids */
    public function reorder(string $key, ?string $parentId, array $ids): void
    {
        $this->ids($parentId, ...$ids);
        $this->change($key, static fn (TreeStructure $tree) => $tree->reorder($parentId, $ids));
    }

    public function delete(string $key, string $id, TreeChildPolicy $policy, ?string $targetId = null): void
    {
        $this->ids($id, $targetId);
        $this->change($key, static fn (TreeStructure $tree) => $tree->delete($id, $policy, $targetId));
    }

    /** @return list<TreePosition> */
    public function subtree(string $key, string $id): array
    {
        $this->key($key);
        $this->ids($id);

        return $this->store->subtree($key, $id);
    }

    /** @return list<TreePosition> */
    public function ancestors(string $key, string $id): array
    {
        $this->key($key);
        $this->ids($id);

        return $this->store->ancestors($key, $id, false);
    }

    /** @return list<TreePosition> */
    public function breadcrumb(string $key, string $id): array
    {
        $this->key($key);
        $this->ids($id);

        return $this->store->ancestors($key, $id, true);
    }

    /** @return list<string> */
    public function keys(): array
    {
        return $this->store->keys();
    }

    /** The whole forest in one query, for the first consumer's tree/list views.
     * @return list<TreePosition> */
    public function nodes(string $key): array
    {
        $this->key($key);

        return $this->store->nodes($key);
    }

    /** @param list<string> $keys
     * @return array<string, list<TreePosition>> */
    public function forests(array $keys): array
    {
        foreach ($keys as $key) {
            $this->key($key);
        }

        return $this->store->forests($keys);
    }

    /** @return list<string> */
    public function check(string $key): array
    {
        $this->key($key);
        $this->requireTree($key);

        return new TreeStructure($this->store->nodes($key))->violations();
    }

    public function rebuild(string $key): int
    {
        $this->key($key);
        $this->requireTree($key);

        return $this->run($key, function () use ($key): int {
            $nodes = new TreeStructure($this->store->nodes($key))->positions();
            $this->store->save($key, $nodes);

            return \count($nodes);
        });
    }

    /** @param callable(TreeStructure): void $change */
    private function change(string $key, callable $change): void
    {
        $this->run($key, function () use ($key, $change): void {
            $tree = new TreeStructure($this->store->nodes($key));

            if ([] !== $tree->violations()) {
                throw new Rejected(Rejection::StoreUnavailable);
            }
            $change($tree);
            $this->store->save($key, $tree->positions());
        });
    }

    private function key(string $key): void
    {
        if (1 !== preg_match('/^[a-z][a-z0-9:._-]{0,63}$/D', $key)) {
            throw new \InvalidArgumentException('Invalid tree key.');
        }
    }

    private function ids(?string ...$ids): void
    {
        foreach ($ids as $id) {
            if (null !== $id && (36 !== \strlen($id) || !Uuid::isValid($id) || strtolower($id) !== $id)) {
                throw new \InvalidArgumentException('Invalid tree node ID.');
            }
        }
    }

    private function requireTree(string $key): void
    {
        if (!\in_array($key, $this->store->keys(), true)) {
            throw new \DomainException('Unknown tree key: ' . $key);
        }
    }
}
