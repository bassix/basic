<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Public counting policy shared by Site, the telemetry collector and scheduled compaction (R-34-40). */
interface UsagePolicy
{
    public function enabled(): bool;

    public function retentionDays(): int;

    public function respectPrivacySignals(): bool;
}
