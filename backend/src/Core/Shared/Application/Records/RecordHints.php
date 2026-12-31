<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/** What the operator has to do for the people behind the records, printed after an export. */
interface RecordHints
{
    /** @return list<string> */
    public function hints(): array;
}
