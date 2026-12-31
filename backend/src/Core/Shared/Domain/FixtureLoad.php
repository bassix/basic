<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** A database-scoped receipt keeps operator edits and deletions intact on subsequent imports. */
final readonly class FixtureLoad
{
    public function __construct(public string $id)
    {
    }
}
