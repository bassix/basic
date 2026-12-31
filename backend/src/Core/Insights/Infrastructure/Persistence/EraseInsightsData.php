<?php

declare(strict_types=1);

namespace App\Core\Insights\Infrastructure\Persistence;

use App\Core\Shared\Application\ModuleDataEraser;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

final readonly class EraseInsightsData implements ModuleDataEraser
{
    public function __construct(private Connection $db)
    {
    }

    public function erase(string $module, string $type, string $key): bool
    {
        if (ModuleRegistry::STATISTICS !== $module || 'counters' !== $type) {
            return false;
        }

        /** @var array{string, string, string, int|string} $row */
        $row = json_decode($key, true, 3, \JSON_THROW_ON_ERROR);
        // Keep a counter that has continued to receive visits since confirmation.
        $this->db->executeStatement(
            'DELETE FROM insights_daily WHERE day = ? AND metric = ? AND bucket = ? AND hits = ?',
            $row,
            [ParameterType::STRING, ParameterType::STRING, ParameterType::STRING, ParameterType::INTEGER],
        );

        return true;
    }
}
