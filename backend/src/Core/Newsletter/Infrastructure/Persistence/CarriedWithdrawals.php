<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Application\ReplayNewsletterErasures;
use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;
use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\ErasureLog;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Infrastructure\Records\PrivateFiles;

/** Carry withdrawal evidence even when the erasure log is empty and import creates no file for it. */
final readonly class CarriedWithdrawals implements CarriedRecords, ErasureLog
{
    public function __construct(private NewsletterErasureLedger $ledger, private ReplayNewsletterErasures $replay)
    {
    }

    public function tables(): array
    {
        return [];
    }

    public function logName(): string
    {
        return FilesystemNewsletterErasureLedger::WITHDRAWALS;
    }

    public function logPath(): string
    {
        return $this->ledger->withdrawalPath();
    }

    public function replayCommand(): string
    {
        return 'app:newsletter:replay-erasures ' . $this->ledger->livePath();
    }

    public function replay(): int
    {
        $erasures = $this->ledger->livePath();

        if (null !== StoragePath::kind($erasures)) {
            // CarriedSubscribers validates and replays both files together.
            return 0;
        }
        PrivateFiles::append($erasures, '');

        return ($this->replay)($erasures);
    }
}
