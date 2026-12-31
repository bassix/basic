<?php

declare(strict_types=1);

namespace App\Core\Insights\Infrastructure\Persistence;

use App\Core\Insights\Application\UsageHit;
use App\Core\Insights\Application\UsageMetric;
use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\RecordTable;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

/** Daily sums without any reference to a person. */
final readonly class CarriedStatistics implements CarriedRecords
{
    private const array KEY = ['day', 'metric', 'bucket'];

    public function __construct(private Connection $db)
    {
    }

    public function tables(): array
    {
        return [new RecordTable('Statistics', 'insights_daily', 'day metric bucket hits:int', self::KEY, replaces: [self::KEY], adapt: fn (array $row): array => $this->sum($this->masked($row)), merges: true)];
    }

    /**
     * A path of an older file can still name a person (#2654). The migration that masks stored paths ran before the import, so the
     * import does the same.
     *
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function masked(array $row): array
    {
        $path = \in_array($row['metric'], [UsageMetric::Page->value, UsageMetric::NotFound->value], true);

        return ($path ? ['bucket' => UsageHit::masked((string) $row['bucket'])] : []) + $row;
    }

    /**
     * Two sums of the file for one key are added: two paths that are one after masking, and two addresses that MariaDB takes for one
     * because it compares without case and accents. The sum then takes the place of the first one.
     *
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function sum(array $row): array
    {
        $present = $this->db->fetchOne('SELECT hits FROM insights_daily WHERE day = ? AND metric = ? AND bucket = ?', [$row['day'], $row['metric'], $row['bucket']], array_fill(0, 3, ParameterType::STRING));

        return ['hits' => (int) $row['hits'] + (int) $present] + $row;
    }
}
