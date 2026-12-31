<?php

declare(strict_types=1);

namespace App\Core\Insights\Application;

use App\Core\Shared\Application\UsagePolicy;

/**
 * The current counting policy: the shared UsagePolicy follows module activation and stored retention/privacy preferences.
 * Off, nothing is counted and the collection endpoint answers 404.
 */
final readonly class InsightsPolicy
{
    /** Distinct buckets per ranked metric and day; the rest of a day is booked as `other` (R-34-09). */
    public const int BUCKETS_PER_DAY = 500;

    /** Buckets per ranked metric kept for a finished day by the daily fold. */
    public const int BUCKETS_KEPT = 100;

    public function __construct(private UsagePolicy $settings)
    {
    }

    public function enabled(): bool
    {
        return $this->settings->enabled();
    }

    public function retentionDays(): int
    {
        return $this->settings->retentionDays();
    }

    public function respectPrivacySignals(): bool
    {
        return $this->settings->respectPrivacySignals();
    }
}
