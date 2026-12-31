<?php

declare(strict_types=1);

namespace App\Core\Insights\Application;

use App\Core\Shared\Application\Clock;

/**
 * The daily aggregation job (R-34-09): folds the long tail of every finished day into `other` and deletes the days
 * older than the retention. Today is never touched; the job can run any number of times.
 *
 * @phpstan-type Result array{folded: int, deleted: int}
 */
final readonly class CompactUsage
{
    public function __construct(private UsageCounts $counts, private InsightsPolicy $policy, private Clock $clock)
    {
    }

    /** @return Result */
    public function __invoke(bool $fold = true): array
    {
        $today = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'))->setTime(0, 0);

        return [
            'folded'  => $fold ? $this->fold($today) : 0,
            'deleted' => $this->counts->purgeBefore($today->modify(\sprintf('-%d days', $this->policy->retentionDays()))->format('Y-m-d')),
        ];
    }

    public function fold(?\DateTimeImmutable $day = null): int
    {
        return $this->counts->fold(($day ?? $this->clock->now())->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d'), InsightsPolicy::BUCKETS_KEPT);
    }
}
