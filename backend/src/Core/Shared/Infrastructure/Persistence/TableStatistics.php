<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;

/** Refresh the current database after a bulk load, including project tables. */
final class TableStatistics
{
    public static function refresh(Connection $db): void
    {
        $platform = $db->getDatabasePlatform();

        if ($platform instanceof PostgreSQLPlatform) {
            $db->executeStatement('ANALYZE');
        } elseif ($platform instanceof MariaDBPlatform && !$db->isTransactionActive()) {
            // ANALYZE TABLE can commit the caller's transaction. Only run it after the outer commit.
            $native = $db->getNativeConnection();

            if ($native instanceof \PDO && $native->inTransaction()) {
                return;
            }
            $tables = $db->fetchFirstColumn("SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name");

            foreach (array_chunk($tables, 50) as $batch) {
                $names = array_map($platform->quoteSingleIdentifier(...), $batch);

                foreach ($db->fetchAllNumeric('ANALYZE TABLE ' . implode(', ', $names)) as $row) {
                    if ('error' === strtolower($row[2])) {
                        throw new \RuntimeException('MariaDB could not refresh table statistics.');
                    }
                }
            }
        }
    }
}
