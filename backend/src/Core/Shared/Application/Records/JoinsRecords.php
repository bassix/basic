<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/**
 * Writes rows that need a new id which only a later row of the file brings (#2511). Runs once inside the transaction of the
 * import, after the last row and before erased persons go, so what it writes about one of them goes too.
 */
interface JoinsRecords
{
    public function joinRecords(RecordReferences $references): void;
}
