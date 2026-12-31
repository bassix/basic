<?php

declare(strict_types=1);

namespace App\Core\Insights\Infrastructure\Persistence;

use App\Core\Insights\Application\UsageHit;
use App\Core\Insights\Application\UsageMetric;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

/**
 * What older versions stored of a path that names a person (issue 2654), as statements that add its count to the masked
 * path of the same day. At most 200 rows are read at a time and only a changed path costs statements. A second run finds nothing.
 */
final readonly class StoredPersonPaths
{
    // Include the fixed metric in the cursor so SQLite can seek through all three primary key columns.
    public const string PAGE = 'SELECT day, bucket, hits FROM insights_daily WHERE metric = ? AND (day, metric, bucket) > (?, ?, ?) AND day >= ? ORDER BY day, metric, bucket LIMIT 200';

    public function __construct(private Connection $connection)
    {
    }

    /** @return iterable<array{string, list<int|string>}> each statement with its parameters, in the order they must run */
    public function statements(?\Closure $releasePage = null): iterable
    {
        // The released migration queues SQL and may run before table creation in a preview.
        if (!$releasePage instanceof \Closure && [] === $this->connection->createSchemaManager()->introspectTableColumnsByUnquotedName('insights_daily')) {
            return;
        }

        foreach ([UsageMetric::Page, UsageMetric::NotFound] as $metric) {
            $day = $path = '';

            while ([] !== $rows = $this->connection->fetchAllAssociative(
                self::PAGE,
                [$metric->value, $day, $metric->value, $path, $day],
                [ParameterType::STRING, ParameterType::STRING, ParameterType::STRING, ParameterType::STRING, ParameterType::STRING],
            )) {
                foreach ($rows as $row) {
                    $day = (string) $row['day'];
                    $path = (string) $row['bucket'];
                    $target = [$day, $metric->value, UsageHit::masked($path)];

                    if ($path === $target[2]) {
                        continue;
                    }

                    yield ['INSERT INTO insights_daily (day, metric, bucket, hits) SELECT ?, ?, ?, 0 WHERE NOT EXISTS (SELECT 1 FROM insights_daily WHERE day = ? AND metric = ? AND bucket = ?)', [...$target, ...$target]];

                    yield ['UPDATE insights_daily SET hits = hits + ? WHERE day = ? AND metric = ? AND bucket = ?', [(int) $row['hits'], ...$target]];

                    yield ['DELETE FROM insights_daily WHERE day = ? AND metric = ? AND bucket = ?', [$day, $target[1], $path]];
                }
                $releasePage?->__invoke();
            }
        }
    }
}
