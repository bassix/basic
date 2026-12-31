<?php

declare(strict_types=1);

namespace App\Core\Insights\Infrastructure\Persistence;

use App\Core\Insights\Application\UsageCounts;
use App\Core\Insights\Application\UsageMetric;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\DBAL\ParameterType;

/**
 * `insights_daily` through DBAL, portable on the three engines (no upsert syntax): an atomic `hits = hits + 1`, and for a
 * new bucket an insert in its own savepoint, so that losing the race to a parallel request on PostgreSQL rolls back only
 * the insert and the increment is retried. The column is `bucket` (and `hits`) because `key` and `value` are keywords.
 */
final readonly class DbalUsageCounts implements UsageCounts
{
    private const string TABLE = 'insights_daily';

    public function __construct(private Connection $connection)
    {
    }

    public function add(string $day, UsageMetric $metric, string $bucket, int $cap): void
    {
        if ($this->increment($day, $metric->value, $bucket)) {
            return;
        }

        if ($metric->ranked() && UsageMetric::OTHER !== $bucket && $this->distinct($day, $metric->value) >= $cap) {
            $bucket = UsageMetric::OTHER;

            if ($this->increment($day, $metric->value, $bucket)) {
                return;
            }
        }

        try {
            $this->connection->transactional(fn (): int|string => $this->connection->insert(self::TABLE, ['day' => $day, 'metric' => $metric->value, 'bucket' => $bucket, 'hits' => 1], ['hits' => ParameterType::INTEGER]));
        } catch (UniqueConstraintViolationException) {
            $this->increment($day, $metric->value, $bucket);
        }
    }

    public function perDay(string $from, string $to, UsageMetric ...$metrics): array
    {
        $names = array_map(static fn (UsageMetric $metric): string => $metric->value, array_values($metrics));
        $rows = $this->connection->fetchAllAssociative('SELECT day, metric, SUM(hits) AS total FROM insights_daily WHERE day >= ? AND day <= ? AND metric IN (?) GROUP BY day, metric ORDER BY day, metric', [$from, $to, $names], [2 => ArrayParameterType::STRING]);

        return array_map(static fn (array $row): array => ['day' => (string) $row['day'], 'metric' => (string) $row['metric'], 'hits' => (int) $row['total']], $rows);
    }

    public function totals(string $from, string $to): array
    {
        $totals = [];

        foreach ($this->connection->fetchAllAssociative('SELECT metric, SUM(hits) AS total FROM insights_daily WHERE day >= ? AND day <= ? GROUP BY metric', [$from, $to]) as $row) {
            $totals[(string) $row['metric']] = (int) $row['total'];
        }

        return $totals;
    }

    public function top(UsageMetric $metric, string $from, string $to, int $limit): array
    {
        // `total` and not `hits` as the alias: ORDER BY would otherwise be read as the column on one engine and as the sum on another
        $rows = $this->connection->createQueryBuilder()
            ->select('bucket', 'SUM(hits) AS total')->from(self::TABLE)
            ->where('day >= :from', 'day <= :to', 'metric = :metric', 'bucket <> :other')
            ->setParameters(['from' => $from, 'to' => $to, 'metric' => $metric->value, 'other' => UsageMetric::OTHER])
            ->groupBy('bucket')->orderBy('total', 'DESC')->addOrderBy('bucket')->setMaxResults($limit)
            ->fetchAllAssociative();

        return array_map(static fn (array $row): array => ['name' => (string) $row['bucket'], 'hits' => (int) $row['total']], array_values($rows));
    }

    public function firstDay(): ?string
    {
        $day = $this->connection->fetchOne('SELECT MIN(day) FROM insights_daily');

        return \is_string($day) ? $day : null;
    }

    public function lastDay(UsageMetric $metric): ?string
    {
        // sorted by the primary key, so the search stops at the first match instead of reading every day
        $day = $this->connection->createQueryBuilder()
            ->select('day')->from(self::TABLE)->where('metric = :metric')->setParameter('metric', $metric->value)
            ->orderBy('day', 'DESC')->setMaxResults(1)
            ->fetchOne();

        return \is_string($day) ? $day : null;
    }

    public function fold(string $beforeDay, int $keep): int
    {
        $ranked = array_map(static fn (UsageMetric $metric): string => $metric->value, array_filter(UsageMetric::cases(), static fn (UsageMetric $metric): bool => $metric->ranked()));
        $groups = $this->connection->fetchAllAssociative('SELECT day, metric FROM insights_daily WHERE day < ? AND metric IN (?) GROUP BY day, metric HAVING COUNT(*) > ?', [$beforeDay, $ranked, $keep + 1], [1 => ArrayParameterType::STRING, 2 => ParameterType::INTEGER]);
        $folded = 0;

        foreach ($groups as $group) {
            $rows = $this->connection->fetchAllAssociative('SELECT bucket, hits FROM insights_daily WHERE day = ? AND metric = ? AND bucket <> ? ORDER BY hits DESC, bucket', [$group['day'], $group['metric'], UsageMetric::OTHER]);
            $tail = \array_slice($rows, $keep);

            $this->connection->transactional(function () use ($group, $tail): void {
                foreach ($tail as $row) {
                    $this->connection->delete(self::TABLE, ['day' => $group['day'], 'metric' => $group['metric'], 'bucket' => $row['bucket']]);
                }
                $sum = array_sum(array_map(static fn (array $row): int => (int) $row['hits'], $tail));

                if (!$this->increment((string) $group['day'], (string) $group['metric'], UsageMetric::OTHER, $sum)) {
                    $this->connection->insert(self::TABLE, ['day' => $group['day'], 'metric' => $group['metric'], 'bucket' => UsageMetric::OTHER, 'hits' => $sum], ['hits' => ParameterType::INTEGER]);
                }
            });
            $folded += \count($tail);
        }

        return $folded;
    }

    public function purgeBefore(string $day): int
    {
        return (int) $this->connection->executeStatement('DELETE FROM insights_daily WHERE day < ?', [$day]);
    }

    private function increment(string $day, string $metric, string $bucket, int $by = 1): bool
    {
        return $this->connection->executeStatement('UPDATE insights_daily SET hits = hits + ? WHERE day = ? AND metric = ? AND bucket = ?', [$by, $day, $metric, $bucket], [ParameterType::INTEGER]) > 0;
    }

    private function distinct(string $day, string $metric): int
    {
        return (int) $this->connection->fetchOne('SELECT COUNT(*) FROM insights_daily WHERE day = ? AND metric = ?', [$day, $metric]);
    }
}
