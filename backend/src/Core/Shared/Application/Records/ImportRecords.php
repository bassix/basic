<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

interface ImportRecords
{
    /** The place of the record file that an operator names: its folder may be behind a link. Asked once, then only this path counts. */
    public function resolve(string $path): string;

    /**
     * @param string $path       as resolve() gives it
     * @param bool   $deleteFile delete the file that was read, after a complete import; the report says whether it is gone
     *
     * @throws RecordsRefused    when nothing was imported
     * @throws ImportUnconfirmed when nobody knows
     */
    public function import(string $path, bool $dryRun, bool $deleteFile = false): RecordReport;
}
