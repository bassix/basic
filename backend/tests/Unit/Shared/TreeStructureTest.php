<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Shared\Domain\TreeStructure;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class TreeStructureTest extends TestCase
{
    public function testInsertMoveReorderAndBothChildDeletionPolicies(): void
    {
        $tree = new TreeStructure([]);
        $tree->insert('a', null, null);
        $tree->insert('b', 'a', null);
        $tree->insert('c', 'b', null);
        $tree->insert('d', null, 'a');
        self::assertSame(['d', 'a', 'b', 'c'], $this->ids($tree));
        $tree->move('b', 'd', null);
        self::assertSame(['d', 'b', 'c', 'a'], $this->ids($tree));
        $tree->reorder(null, ['a', 'd']);
        self::assertSame(['a', 'd', 'b', 'c'], $this->ids($tree));
        $tree->delete('b', TreeChildPolicy::MoveUp, null);
        self::assertSame(['a', 'd', 'c'], $this->ids($tree));
        self::assertSame('d', $tree->get('c')->parentId);
        $tree->delete('d', TreeChildPolicy::Reassign, 'a');
        self::assertSame(['a', 'c'], $this->ids($tree));
        self::assertSame('a', $tree->get('c')->parentId);
        $tree->delete('a', TreeChildPolicy::Reassign, null);
        self::assertEquals([new TreePosition('c', null, 0, 1, 2, 0)], $tree->positions());
    }

    public function testInvalidMovesAndReordersPreserveTheStructure(): void
    {
        $tree = new TreeStructure([new TreePosition('a', null, 0), new TreePosition('b', 'a', 0), new TreePosition('c', null, 1)]);
        $before = $tree->positions();

        foreach ([
            fn () => $tree->move('a', 'b', null),
            fn () => $tree->move('a', 'a', null),
            fn () => $tree->move('c', null, 'b'),
            fn () => $tree->move('c', 'missing', null),
            fn () => $tree->reorder(null, ['a', 'a']),
            fn () => $tree->insert('new', null, 'b'),
            fn () => $tree->delete('a', TreeChildPolicy::Reassign, 'b'),
        ] as $operation) {
            try {
                $operation();
                self::fail('Invalid structural change accepted.');
            } catch (\DomainException) {
                self::assertEquals($before, $tree->positions());
            }
        }
    }

    public function testCheckAndRebuildUseAdjacencyRatherThanBrokenIntervals(): void
    {
        $tree = new TreeStructure([new TreePosition('b', 'a', 8, 99, -1, 5), new TreePosition('a', null, 2, 7, 7, 4)]);
        self::assertCount(2, $tree->violations());
        $rebuilt = $tree->positions();
        self::assertEquals([new TreePosition('a', null, 0, 1, 4, 0), new TreePosition('b', 'a', 0, 2, 3, 1)], $rebuilt);
        self::assertSame([], new TreeStructure($rebuilt)->violations());

        foreach ([
            [new TreePosition('a', 'missing', 0)],
            [new TreePosition('a', 'b', 0), new TreePosition('b', 'a', 0)],
        ] as $nodes) {
            self::assertNotEmpty(new TreeStructure($nodes)->violations());
        }
    }

    /** @return list<string> */
    private function ids(TreeStructure $tree): array
    {
        return array_map(static fn (TreePosition $node): string => $node->id, $tree->positions());
    }
}
