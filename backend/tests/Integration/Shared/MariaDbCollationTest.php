<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * #1011: on MariaDB the schema must not depend on the server default collation (utf8mb4_uca1400_ai_ci on a stock
 * mariadb:11.4, which cannot be compared with utf8mb4_unicode_ci: error 1267). Every table and character column is
 * utf8mb4_unicode_ci, except the binary collations that are intended. A no-op on SQLite and PostgreSQL.
 */
#[Group('critical')]
final class MariaDbCollationTest extends KernelTestCase
{
    private const string COLLATION = 'utf8mb4_unicode_ci';

    /** Framework tables outside the ORM schema (schema_filter in doctrine.yaml); created by their own tooling. */
    private const array FRAMEWORK_TABLES = ['doctrine_migration_versions', 'messenger_messages'];

    /** Intended binary collations: `table.column` or `table` (the whole table). JSON columns are detected, not listed. */
    private const array BINARY_ALLOWED = [
        'app_session',
        'app_user.email',
        // The address of a person, and a contact detail that can be one: compared byte for byte (#2506, #2860).
        'customer_person.email',
        'customer_contact.value',
        // An issued number stays reserved for ever and is compared exactly, as SQLite and PostgreSQL do. Numbers are ASCII in
        // capitals, so uniqueness and the search in small letters are the same on every engine (#2905, #3021).
        'customer_number.issued',
        // The same address, compared byte for byte, before a customer exists for it (#2512).
        'customer_registration.email',
        'customer_registration.pending_email',
        // The session table of the customer area, a copy of app_session: ids and data are bytes (#2508, approved 2026-12-23).
        'customer_session',
        'media_folder.name_lower',
    ];

    public function testEveryTableAndColumnUsesTheUnicodeCollation(): void
    {
        self::bootKernel();
        $connection = self::getContainer()->get(Connection::class);

        if (!$connection->getDatabasePlatform() instanceof MariaDBPlatform) {
            // phpunit.dist.xml fails on skipped tests: other engines pass vacuously.
            self::addToAssertionCount(1);

            return;
        }

        $offenders = [];

        foreach ($connection->fetchAllAssociative('SELECT TABLE_NAME, TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = \'BASE TABLE\'') as $row) {
            if (!$this->isAllowed($row['TABLE_NAME'], $row['TABLE_COLLATION'], null, false)) {
                $offenders[] = $row['TABLE_NAME'] . ' (table: ' . $row['TABLE_COLLATION'] . ')';
            }
        }

        $json = $connection->fetchFirstColumn('SELECT CONCAT(TABLE_NAME, \'.\', CONSTRAINT_NAME) FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CHECK_CLAUSE LIKE \'%json_valid%\'');

        foreach ($connection->fetchAllAssociative('SELECT TABLE_NAME, COLUMN_NAME, COLLATION_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLLATION_NAME IS NOT NULL') as $row) {
            $isJson = 'longtext' === $row['COLUMN_TYPE'] && \in_array($row['TABLE_NAME'] . '.' . $row['COLUMN_NAME'], $json, true);

            if (!$this->isAllowed($row['TABLE_NAME'], $row['COLLATION_NAME'], $row['COLUMN_NAME'], $isJson)) {
                $offenders[] = $row['TABLE_NAME'] . '.' . $row['COLUMN_NAME'] . ' (' . $row['COLLATION_NAME'] . ')';
            }
        }

        self::assertSame([], $offenders, 'Tables or columns outside ' . self::COLLATION . ' and the intended binary collations: pin the collation explicitly in the migration (#1011).');
    }

    private function isAllowed(string $table, string $collation, ?string $column, bool $isJson): bool
    {
        if (\in_array($table, self::FRAMEWORK_TABLES, true) || self::COLLATION === $collation) {
            return true;
        }

        return 'utf8mb4_bin' === $collation && ($isJson || \in_array($table, self::BINARY_ALLOWED, true) || (null !== $column && \in_array($table . '.' . $column, self::BINARY_ALLOWED, true)));
    }
}
