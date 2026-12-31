<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** Persisted structural identity; DBAL projects scalar TreePosition snapshots for traversal. */
class TreeNode
{
    public function __construct(public readonly string $id, public readonly TreeKey $tree, public readonly ?self $parent, public readonly int $sortOrder, public readonly int $lft, public readonly int $rgt, public readonly int $depth)
    {
    }
}
