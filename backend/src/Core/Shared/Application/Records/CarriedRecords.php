<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/**
 * One context declares its records that survive a rebuild (#2600, docs/records-carry-over.md). Rows are copied as they are: no use
 * case and no domain event runs, so an import never sends a mail. A build-out declares its own tables the same way.
 */
interface CarriedRecords
{
    /** @return list<RecordTable> */
    public function tables(): array;
}
