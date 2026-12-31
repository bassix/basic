<?php

declare(strict_types=1);

namespace App\Core\Insights\Application;

/** The aggregate counters per day (R-34-01): the only thing the module persists. Days are `YYYY-MM-DD` in UTC. */
interface UsageCounts
{
    /**
     * Adds one to a counter. A ranked metric that already holds `$cap` distinct buckets that day books a new bucket
     * as {@see UsageMetric::OTHER}.
     */
    public function add(string $day, UsageMetric $metric, string $bucket, int $cap): void;

    /**
     * The sums per day of the given metrics, every bucket included (also {@see UsageMetric::OTHER}); a day without a
     * count is not in the list.
     *
     * @return list<array{day: string, metric: string, hits: int}>
     */
    public function perDay(string $from, string $to, UsageMetric ...$metrics): array;

    /** @return array<string, int> the sum of each metric over the days, by the value of {@see UsageMetric} */
    public function totals(string $from, string $to): array;

    /**
     * The `$limit` largest buckets of a ranked metric over the days, without {@see UsageMetric::OTHER}.
     *
     * @return list<array{name: string, hits: int}>
     */
    public function top(UsageMetric $metric, string $from, string $to, int $limit): array;

    /** The oldest day that holds a count, null while nothing was ever counted. */
    public function firstDay(): ?string;

    /** The newest day that holds a count of the metric. */
    public function lastDay(UsageMetric $metric): ?string;

    /** Folds the buckets of finished days beyond the `$keep` largest per day and ranked metric into `other`; returns the buckets folded. */
    public function fold(string $beforeDay, int $keep): int;

    /** Deletes the days before `$day`; returns the rows deleted. */
    public function purgeBefore(string $day): int;
}
