<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Shared\Infrastructure\Persistence\TableStatistics;
use Doctrine\DBAL\Connection;

/** Prepare planner statistics immediately after a bulk load. */
final readonly class FixtureStatistics
{
    public function __construct(private Connection $connection)
    {
    }

    public function analyze(): void
    {
        TableStatistics::refresh($this->connection);
    }
}
