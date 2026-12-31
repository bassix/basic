<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Connection;

final class TableSnapshot
{
    /** @return array<string, list<array<string, mixed>>> */
    public static function database(Connection $db): array
    {
        $tables = [];

        foreach ($db->createSchemaManager()->introspectTableNames() as $name) {
            $tables[$name->toString()] = self::rows($db->fetchAllAssociative('SELECT * FROM ' . $name->toSQL($db->getDatabasePlatform())));
        }
        ksort($tables);

        return $tables;
    }

    /** @return list<array<string, mixed>> */
    public static function table(Connection $db, string $table): array
    {
        return self::rows($db->fetchAllAssociative('SELECT * FROM ' . $db->quoteSingleIdentifier($table)));
    }

    /**
     * Keep duplicates and strict column values for assertSame, regardless of physical row order.
     *
     * @param list<array<string, mixed>> $rows
     *
     * @return list<array<string, mixed>>
     */
    public static function rows(array $rows): array
    {
        foreach ($rows as $index => $row) {
            foreach ($row as $column => $value) {
                // PostgreSQL returns binary columns as streams.
                if (\is_resource($value)) {
                    $bytes = stream_get_contents($value);

                    if (false === $bytes) {
                        throw new \RuntimeException('Cannot read binary column ' . $column);
                    }
                    $rows[$index][$column] = $bytes;
                }
            }
        }

        // A regular array comparison can tie distinct numeric strings such as "01" and "1".
        usort($rows, static fn (array $a, array $b): int => strcmp(serialize($a), serialize($b)));

        return $rows;
    }
}
