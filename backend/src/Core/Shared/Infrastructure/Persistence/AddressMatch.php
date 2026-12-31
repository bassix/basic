<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;

/**
 * The indexed condition "this stored address, normalized, is :address" for tables that keep an address as it was typed.
 * Their writers accept ASCII addresses only, so lower case is the whole difference. Each engine has its own index:
 * the collation of the column on MariaDB, a NOCASE index on SQLite and an index on lower() on PostgreSQL.
 */
final readonly class AddressMatch
{
    public static function condition(Connection $db, string $column): string
    {
        $platform = $db->getDatabasePlatform();

        // The column collation also ignores accents: the binary compare keeps two addresses apart.
        return match (true) {
            $platform instanceof AbstractMySQLPlatform => $column . ' = :address AND LOWER(' . $column . ') COLLATE utf8mb4_bin = :address',
            $platform instanceof SQLitePlatform        => $column . ' = :address COLLATE NOCASE',
            default                                    => 'LOWER(' . $column . ') = :address',
        };
    }
}
