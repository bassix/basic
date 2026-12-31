<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

interface ExportRecords
{
    /** @return list<RecordObstacle> */
    public function obstacles(): array;

    /**
     * @param list<string> $accepted codes of obstacles the operator accepts
     *
     * @throws RecordsRefused
     */
    public function export(bool $dryRun, array $accepted = []): RecordReport;
}
