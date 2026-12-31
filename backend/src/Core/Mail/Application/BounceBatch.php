<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

final readonly class BounceBatch
{
    /** @param array<int,string> $messages raw message bytes by UID, each already bounded to DsnParser::MAX_BYTES */
    public function __construct(public int $uidValidity, public array $messages, public int $highestScannedUid, public bool $hasMore, public bool $cursorReset, public int $unreadable = 0)
    {
    }
}
