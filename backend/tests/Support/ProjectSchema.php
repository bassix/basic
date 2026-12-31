<?php

declare(strict_types=1);

namespace App\Tests\Support;

use DAMA\DoctrineTestBundle\PHPUnit\PHPUnitExtension;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;

/**
 * Tables and columns of a build-out for one test class, on a connection of their own: MariaDB ends a transaction with every CREATE TABLE.
 * The class makes them in setUpBeforeClass() and takes them away in tearDownAfterClass().
 */
trait ProjectSchema
{
    private static function outside(): Connection
    {
        // The transaction around a test ends only when the next one starts; until then it would block the tables.
        PHPUnitExtension::rollBack();
        self::bootKernel();
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::ensureKernelShutdown();

        return $db;
    }

    /** @param string $table also `schema.table` */
    private static function quoted(Connection $db, string $table): string
    {
        return implode('.', array_map($db->quoteSingleIdentifier(...), explode('.', $table)));
    }

    /** @return 'mariadb'|'postgresql'|'sqlite' */
    private static function engine(Connection $db): string
    {
        return match (true) {
            $db->getDatabasePlatform() instanceof PostgreSQLPlatform => 'postgresql',
            $db->getDatabasePlatform() instanceof SQLitePlatform     => 'sqlite',
            default                                                  => 'mariadb',
        };
    }

    private static function dropTable(Connection $db, string $table): void
    {
        $db->executeStatement('DROP TABLE IF EXISTS ' . self::quoted($db, $table) . ('postgresql' === self::engine($db) ? ' CASCADE' : ''));
    }

    /** @param list<string> $columns */
    private static function dropColumns(Connection $db, string $table, array $columns): void
    {
        $present = array_map(strval(...), 'sqlite' === self::engine($db)
            ? $db->fetchFirstColumn('SELECT name FROM pragma_table_xinfo(?)', [$table])
            : $db->fetchFirstColumn('SELECT column_name FROM information_schema.columns WHERE table_name = ?', [$table]));

        foreach (array_intersect($columns, $present) as $column) {
            $db->executeStatement('ALTER TABLE ' . self::quoted($db, $table) . ' DROP COLUMN ' . $db->quoteSingleIdentifier($column));
        }
    }
}
