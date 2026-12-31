<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\ConsentRecord;

/** Append-only (R-30-10): there is no update; the only removal is the erasure of the whole subscriber. */
interface ConsentRecords
{
    public function add(ConsentRecord $record): void;

    /** Stages a record without writing; `Subscribers::flushAndClear()` writes it. */
    public function stage(ConsentRecord $record): void;

    /** @return list<ConsentRecord> oldest first */
    public function of(string $subscriberId): array;

    public function deleteOf(string $subscriberId): void;
}
