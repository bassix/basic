<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** Durable concurrency token, separate from domain labels and routes. */
class TreeKey
{
    public function __construct(public readonly string $id, public readonly int $revision = 0)
    {
    }
}
