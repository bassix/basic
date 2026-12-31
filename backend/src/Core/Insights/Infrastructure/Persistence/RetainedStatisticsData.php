<?php

declare(strict_types=1);

namespace App\Core\Insights\Infrastructure\Persistence;

use App\Core\Shared\Application\RetainedModuleData;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;

/** Retained records, including trash, require disclosure even while the feature is off. */
final readonly class RetainedStatisticsData implements RetainedModuleData
{
    public function __construct(private Connection $db)
    {
    }

    public function existsFor(string $module): bool
    {
        return ModuleRegistry::STATISTICS === $module && (false !== $this->db->fetchOne('SELECT 1 FROM insights_daily LIMIT 1'));
    }

    public function counts(): array
    {
        return [
            'counters' => (int) $this->db->fetchOne('SELECT COUNT(*) FROM insights_daily'),
        ];
    }

    public function targets(): iterable
    {
        foreach ($this->db->iterateNumeric('SELECT day, metric, bucket, hits FROM insights_daily') as $row) {
            yield 'counters' => json_encode($row, \JSON_THROW_ON_ERROR);
        }
    }
}
