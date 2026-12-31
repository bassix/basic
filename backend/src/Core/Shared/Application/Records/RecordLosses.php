<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/** Rows of a carried table that stay behind, named in the output of the export. */
interface RecordLosses
{
    /** @return list<array{table: string, count: int, reason: string}> */
    public function losses(): array;
}
