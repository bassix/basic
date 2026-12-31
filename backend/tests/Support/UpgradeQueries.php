<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;

/** The SQL an operator runs before an update, executed as docs/media.md has it. An upgrade note moves at the release, so no test reads one. */
final class UpgradeQueries
{
    /**
     * The pictures without a description (#2598), each with the scheduled publication that uses it, if one does.
     *
     * @return array<string, list<string>> the entries by picture id; empty for a picture no schedule uses
     */
    public static function picturesWithoutDescription(Connection $connection): array
    {
        $platform = $connection->getDatabasePlatform();
        $engine = match (true) {
            $platform instanceof PostgreSQLPlatform => 'PostgreSQL',
            $platform instanceof SQLitePlatform     => 'SQLite',
            default                                 => 'MariaDB',
        };
        $guide = (string) file_get_contents(__DIR__ . '/../../../docs/media.md');

        if (1 !== preg_match('/^-- ' . $engine . ', pictures without a description\n(.*?);$/ms', $guide, $found)) {
            throw new \LogicException('docs/media.md has no query for ' . $engine . '.');
        }
        $pictures = [];

        foreach ($connection->fetchAllAssociative($found[1]) as $row) {
            $pictures[(string) $row['id']] ??= [];

            if (null !== $row['entry']) {
                $pictures[(string) $row['id']][] = (string) $row['entry'];
            }
        }

        return $pictures;
    }
}
