<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** Small website forests: deterministic O(N) numbering, without replacing node identities. */
final class TreeStructure
{
    /** @var array<string, TreePosition> */
    private array $nodes = [];

    /** @param list<TreePosition> $nodes */
    public function __construct(array $nodes)
    {
        foreach ($nodes as $node) {
            if (isset($this->nodes[$node->id])) {
                throw new \DomainException('Duplicate tree node: ' . $node->id);
            }
            $this->nodes[$node->id] = $node;
        }
    }

    public function insert(string $id, ?string $parentId, ?string $beforeId): void
    {
        if (isset($this->nodes[$id])) {
            throw new \DomainException('Tree node already exists: ' . $id);
        }
        $this->requireParent($parentId);

        if (null !== $beforeId && $this->get($beforeId)->parentId !== $parentId) {
            throw new \DomainException('The insertion anchor must be a destination sibling.');
        }
        $this->nodes[$id] = new TreePosition($id, $parentId, 0);
        $this->place($id, $parentId, $beforeId);
    }

    public function move(string $id, ?string $parentId, ?string $beforeId): void
    {
        $node = $this->get($id);
        $this->requireParent($parentId);
        $this->refuseDescendant($id, $parentId);

        if ($id === $beforeId && $node->parentId === $parentId) {
            return;
        }
        $this->place($id, $parentId, $beforeId);
        $this->order($node->parentId, $this->children($node->parentId));
    }

    public function insertSibling(string $id, string $siblingId, bool $before): void
    {
        $sibling = $this->get($siblingId);
        $ids = $this->children($sibling->parentId);
        $offset = array_search($siblingId, $ids, true);

        if (false === $offset) {
            throw new \LogicException('Missing tree sibling.');
        }
        $this->insert($id, $sibling->parentId, $before ? $siblingId : ($ids[$offset + 1] ?? null));
    }

    /** @param list<string> $ids */
    public function reorder(?string $parentId, array $ids): void
    {
        $this->requireParent($parentId);
        $expected = $this->children($parentId);
        $actual = $ids;
        sort($expected);
        sort($actual);

        if ($actual !== $expected) {
            throw new \DomainException('Reorder requires every sibling exactly once.');
        }
        $this->order($parentId, $ids);
    }

    public function delete(string $id, TreeChildPolicy $policy, ?string $targetId): void
    {
        $node = $this->get($id);
        $parentId = TreeChildPolicy::MoveUp === $policy ? $node->parentId : $targetId;
        $this->requireParent($parentId);
        $this->refuseDescendant($id, $parentId);
        $children = $this->children($id);
        $siblings = $this->children($parentId);

        if ($node->parentId === $parentId) {
            $offset = array_search($id, $siblings, true);

            if (false === $offset) {
                throw new \LogicException('Missing tree sibling.');
            }
            array_splice($siblings, $offset, 1, $children);
        } else {
            $siblings = [...$siblings, ...$children];
        }
        unset($this->nodes[$id]);
        $this->order($parentId, $siblings);

        if ($node->parentId !== $parentId) {
            $this->order($node->parentId, $this->children($node->parentId));
        }
    }

    /** Rebuild only from adjacency/order; corrupt endpoints never influence the result.
     * @return list<TreePosition> */
    public function positions(): array
    {
        $children = [];

        foreach ($this->nodes as $node) {
            $this->requireParent($node->parentId);
            $children[$node->parentId ?? ''][] = $node;
        }

        foreach ($children as &$siblings) {
            usort($siblings, static fn (TreePosition $a, TreePosition $b): int => [$a->sortOrder, $a->id] <=> [$b->sortOrder, $b->id]);
        }
        unset($siblings);
        $result = [];
        $counter = 0;
        $this->visit(null, 0, $children, $result, $counter);

        if (\count($result) !== \count($this->nodes)) {
            throw new \DomainException('Tree adjacency contains a cycle.');
        }
        usort($result, static fn (TreePosition $a, TreePosition $b): int => $a->lft <=> $b->lft);

        return $result;
    }

    /** @return list<string> */
    public function violations(): array
    {
        try {
            $expected = $this->positions();
        } catch (\DomainException $error) {
            return [$error->getMessage()];
        }
        $errors = [];

        foreach ($expected as $position) {
            $stored = $this->nodes[$position->id];

            if ($position->parentId !== $stored->parentId || $position->sortOrder !== $stored->sortOrder || $position->lft !== $stored->lft || $position->rgt !== $stored->rgt || $position->depth !== $stored->depth) {
                $errors[] = 'Invalid tree position: ' . $position->id;
            }
        }

        return $errors;
    }

    public function get(string $id): TreePosition
    {
        return $this->nodes[$id] ?? throw new \DomainException('Unknown tree node: ' . $id);
    }

    /** @return list<string> */
    private function children(?string $parentId): array
    {
        $nodes = array_filter($this->nodes, static fn (TreePosition $node): bool => $parentId === $node->parentId);
        uasort($nodes, static fn (TreePosition $a, TreePosition $b): int => [$a->sortOrder, $a->id] <=> [$b->sortOrder, $b->id]);

        return array_keys($nodes);
    }

    private function requireParent(?string $parentId): void
    {
        if (null !== $parentId) {
            $this->get($parentId);
        }
    }

    private function refuseDescendant(string $id, ?string $parentId): void
    {
        $seen = [];

        while (null !== $parentId) {
            if ($id === $parentId || isset($seen[$parentId])) {
                throw new \DomainException('A subtree cannot become its own ancestor.');
            }
            $seen[$parentId] = true;
            $parentId = $this->get($parentId)->parentId;
        }
    }

    private function place(string $id, ?string $parentId, ?string $beforeId): void
    {
        $siblings = array_values(array_filter($this->children($parentId), static fn (string $sibling): bool => $id !== $sibling));
        $offset = null === $beforeId ? \count($siblings) : array_search($beforeId, $siblings, true);

        if (false === $offset) {
            throw new \DomainException('The insertion anchor must be a destination sibling.');
        }
        array_splice($siblings, $offset, 0, [$id]);
        $this->order($parentId, $siblings);
    }

    /** @param list<string> $ids */
    private function order(?string $parentId, array $ids): void
    {
        foreach ($ids as $index => $id) {
            $this->nodes[$id] = new TreePosition($id, $parentId, $index);
        }
    }

    /** @param array<string, list<TreePosition>> $children
     * @param list<TreePosition> $result */
    private function visit(?string $parentId, int $depth, array $children, array &$result, int &$counter): void
    {
        foreach ($children[$parentId ?? ''] ?? [] as $index => $node) {
            $lft = ++$counter;
            $this->visit($node->id, $depth + 1, $children, $result, $counter);
            $result[] = new TreePosition($node->id, $parentId, $index, $lft, ++$counter, $depth);
        }
    }
}
