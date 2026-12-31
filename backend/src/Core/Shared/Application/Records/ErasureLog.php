<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/** An erasure log on the mail volume. It travels with the records, and its replay runs after the import. */
interface ErasureLog
{
    public function logName(): string;

    public function logPath(): string;

    /** The command an operator runs when the replay failed. */
    public function replayCommand(): string;

    /** @return int records that were erased again */
    public function replay(): int;
}
