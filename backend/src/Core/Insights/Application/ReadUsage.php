<?php

declare(strict_types=1);

namespace App\Core\Insights\Application;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleSwitches;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * The read of the dashboard and of the page Statistics (R-34-30, R-34-50): the last 7, 30 or 90 days including today
 * (UTC) with visitors, page views and missing pages per day, the ten largest pages, referrers and missing pages, and
 * the totals of the period before. `visitors` is the sum of the daily estimates, not a count of unique people over the
 * range (R-34-02); the folded rest (`other`) counts in the totals but is not ranked.
 *
 * Today is not over, so a comparison pairs only the full days: `previous` sums the days that lie exactly one range
 * before them, the counterpart of today is left out. It is null until every one of those days was counted without a
 * break: a day with the module off has no count and would read as a day without a visit. So counting starts at the first
 * stored day or, if that is later, on the day the module was last switched on (`resumed`).
 *
 * @phpstan-type Ranked list<array{name: string, hits: int}>
 * @phpstan-type Day array{day: string, visitors: int, pageViews: int, notFound: int}
 * @phpstan-type Previous array{from: string, to: string, days: int, visitors: int, pageViews: int, notFound: int}
 * @phpstan-type Quiet array{since: string, average: int}
 * @phpstan-type Summary array{range: string, enabled: bool, from: string, to: string, visitors: int, pageViews: int, daily: list<Day>, pages: Ranked, referrers: Ranked, notFound: Ranked, notFoundTotal: int, since: string|null, resumed: string|null, retentionDays: int, previous: Previous|null, quiet: Quiet|null}
 */
final readonly class ReadUsage
{
    public const array RANGES = ['7d' => 7, '30d' => 30, '90d' => 90];

    public const int TOP = 10;

    /** Full days without a page view before the silence is worth a warning. */
    public const int QUIET_DAYS = 3;

    /** A website with fewer page views a day than this is silent for days without anything being wrong. */
    public const int QUIET_FROM_AVERAGE = 5;

    /** The days before the silence that say what is usual. */
    private const int USUAL_DAYS = 30;

    public function __construct(private UsageCounts $counts, private Clock $clock, private InsightsPolicy $policy, private ModuleSwitches $switches)
    {
    }

    /**
     * @return Summary
     *
     * @throws Rejected `validation` for a range that is not in {@see self::RANGES}
     */
    public function __invoke(string $range): array
    {
        $days = self::RANGES[$range] ?? throw new Rejected(Rejection::Validation, violations: [['field' => 'range', 'code' => 'invalid']]);
        $today = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'))->setTime(0, 0);
        $from = $this->before($today, $days - 1);
        $to = $this->before($today, 0);
        $daily = $this->daily($today, $days);
        $since = $this->counts->firstDay();
        $resumed = $this->resumed($since);
        $start = $resumed ?? $since;

        return [
            'range'         => $range,
            'enabled'       => $this->policy->enabled(),
            'from'          => $from,
            'to'            => $to,
            'visitors'      => array_sum(array_column($daily, 'visitors')),
            'pageViews'     => array_sum(array_column($daily, 'pageViews')),
            'daily'         => $daily,
            'pages'         => $this->paths(UsageMetric::Page, $from, $to),
            'referrers'     => $this->counts->top(UsageMetric::Referrer, $from, $to, self::TOP),
            'notFound'      => $this->paths(UsageMetric::NotFound, $from, $to),
            'notFoundTotal' => array_sum(array_column($daily, 'notFound')),
            'since'         => $since,
            'resumed'       => $resumed,
            'retentionDays' => $this->policy->retentionDays(),
            'previous'      => null === $start ? null : $this->previous($today, $days, $start),
            'quiet'         => null === $start ? null : $this->quiet($today, $start),
        ];
    }

    /**
     * Protect readers even if an old writer supplied a bucket after the migration.
     *
     * @return Ranked
     */
    private function paths(UsageMetric $metric, string $from, string $to): array
    {
        // Even buckets below the cut can add up to the most visited page. Admission caps each day at 500.
        $hits = [];

        foreach ($this->counts->top($metric, $from, $to, \PHP_INT_MAX) as $row) {
            $name = UsageHit::masked($row['name']);
            $hits[$name] = ($hits[$name] ?? 0) + $row['hits'];
        }
        ksort($hits, \SORT_STRING);
        arsort($hits, \SORT_NUMERIC);
        $rows = [];

        foreach (\array_slice($hits, 0, self::TOP, true) as $name => $count) {
            $rows[] = ['name' => (string) $name, 'hits' => $count];
        }

        return $rows;
    }

    /** @return list<Day> every day of the range, oldest first, a day without a count with zeros */
    private function daily(\DateTimeImmutable $today, int $days): array
    {
        $hits = [];

        foreach ($this->counts->perDay($this->before($today, $days - 1), $this->before($today, 0), UsageMetric::Visitors, UsageMetric::Views, UsageMetric::NotFound) as $row) {
            $hits[$row['day']][$row['metric']] = $row['hits'];
        }
        $daily = [];

        for ($back = $days - 1; $back >= 0; --$back) {
            $day = $this->before($today, $back);
            $daily[] = [
                'day'       => $day,
                'visitors'  => $hits[$day][UsageMetric::Visitors->value] ?? 0,
                'pageViews' => $hits[$day][UsageMetric::Views->value] ?? 0,
                'notFound'  => $hits[$day][UsageMetric::NotFound->value] ?? 0,
            ];
        }

        return $daily;
    }

    /** The day (UTC) the module was last switched on, if days before it were counted; null when counting never paused. */
    private function resumed(?string $since): ?string
    {
        $day = $this->switches->lastSwitch(ModuleRegistry::STATISTICS)?->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d');

        return null !== $since && null !== $day && $day > $since ? $day : null;
    }

    /** @return Previous|null */
    private function previous(\DateTimeImmutable $today, int $days, string $start): ?array
    {
        $from = $this->before($today, 2 * $days - 1);

        if ($start > $from) {
            return null;
        }
        $to = $this->before($today, $days + 1);
        $totals = $this->counts->totals($from, $to);

        return [
            'from'      => $from,
            'to'        => $to,
            'days'      => $days - 1,
            'visitors'  => $totals[UsageMetric::Visitors->value] ?? 0,
            'pageViews' => $totals[UsageMetric::Views->value] ?? 0,
            'notFound'  => $totals[UsageMetric::NotFound->value] ?? 0,
        ];
    }

    /**
     * A website that was visited and then has no page view for full days: the first silent day and what was usual
     * before it. It does not depend on the range, because a silence longer than the range would hide its own reason.
     * After a pause of the module only the days since then count: the days off are no silence.
     *
     * @return Quiet|null
     */
    private function quiet(\DateTimeImmutable $today, string $start): ?array
    {
        $last = $this->counts->lastDay(UsageMetric::Views);

        if (null === $last || $last < $start || $last >= $this->before($today, self::QUIET_DAYS)) {
            return null;
        }
        $lastDay = new \DateTimeImmutable($last, new \DateTimeZone('UTC'));
        $from = max($start, $this->before($lastDay, self::USUAL_DAYS - 1));
        $usualDays = 1 + (int) new \DateTimeImmutable($from, new \DateTimeZone('UTC'))->diff($lastDay)->days;
        $average = ($this->counts->totals($from, $last)[UsageMetric::Views->value] ?? 0) / $usualDays;

        return $average < self::QUIET_FROM_AVERAGE ? null : ['since' => $this->before($lastDay, -1), 'average' => (int) round($average)];
    }

    /** The day `$days` before `$day` as `YYYY-MM-DD`; a negative number of days lies after it. */
    private function before(\DateTimeImmutable $day, int $days): string
    {
        return $day->modify(\sprintf('%+d days', -$days))->format('Y-m-d');
    }
}
