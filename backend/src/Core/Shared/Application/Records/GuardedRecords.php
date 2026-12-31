<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/** Records that cannot leave at any moment, or only fit an installation with the same host key. */
interface GuardedRecords
{
    /** @return list<RecordObstacle> what stands against an export right now */
    public function obstacles(): array;

    /** @return list<RecordMark> host keys on which both installations must agree */
    public function marks(): array;
}
