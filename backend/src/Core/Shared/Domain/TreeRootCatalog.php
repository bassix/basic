<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** One optimistic revision covers a consumer's root labels and complete display order. */
class TreeRootCatalog
{
    public function __construct(public readonly string $consumer, public readonly int $revision = 0)
    {
    }
}
