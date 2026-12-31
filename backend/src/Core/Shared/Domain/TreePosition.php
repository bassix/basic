<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** A structural snapshot; labels, URLs and permissions belong to the consumer. */
final readonly class TreePosition
{
    public function __construct(public string $id, public ?string $parentId, public int $sortOrder, public int $lft = 0, public int $rgt = 0, public int $depth = 0)
    {
    }
}
