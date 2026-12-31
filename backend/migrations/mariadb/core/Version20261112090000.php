<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * The schema must not depend on the MariaDB server default collation (#1011). Migrations that created tables without an
 * explicit collation inherited the server default; on a stock mariadb:11.4 that is utf8mb4_uca1400_ai_ci, which cannot be
 * compared with the utf8mb4_unicode_ci columns (error 1267). Servers that already default to utf8mb4_unicode_ci (Dev, Stage,
 * local) have nothing to convert: the discovery below finds no table or column and this migration emits no statement.
 *
 * Only what is wrong is touched: tables and character columns whose collation is neither utf8mb4_unicode_ci nor
 * utf8mb4_bin (intended for JSON columns, app_user.email, customer.email, media_folder.name_lower and app_session). The
 * column type, nullability and default are re-stated unchanged; only the collation changes, so no value is rewritten
 * apart from the re-encoding of the comparison weights. Foreign keys that touch a converted table are dropped and re-created unchanged around the conversion. Framework tables outside the ORM schema (doctrine_migration_versions, messenger_messages) are left alone.
 */
final class Version20261112090000 extends AbstractMigration
{
    private const COLLATION = 'utf8mb4_unicode_ci';
    private const SKIPPED_TABLES = ['doctrine_migration_versions', 'messenger_messages'];

    public function getDescription(): string
    {
        return 'Pin utf8mb4_unicode_ci on tables and columns that inherited the MariaDB server default collation (#1011).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof \Doctrine\DBAL\Platforms\MariaDBPlatform, 'MariaDB only.');

        $tables = $this->connection->fetchFirstColumn(
            'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = \'BASE TABLE\' AND TABLE_COLLATION NOT IN (:unicode, \'utf8mb4_bin\') ORDER BY TABLE_NAME',
            ['unicode' => self::COLLATION],
        );
        $columns = $this->connection->fetchAllAssociative(
            'SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, COLUMN_COMMENT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLLATION_NAME IS NOT NULL AND COLLATION_NAME NOT IN (:unicode, \'utf8mb4_bin\') ORDER BY TABLE_NAME, ORDINAL_POSITION',
            ['unicode' => self::COLLATION],
        );

        $clauses = [];

        foreach ($tables as $table) {
            $clauses[$table] = [];
        }

        foreach ($columns as $column) {
            $clauses[$column['TABLE_NAME']] ??= [];
            $clauses[$column['TABLE_NAME']][] = $this->modifyClause($column);
        }

        foreach (self::SKIPPED_TABLES as $skipped) {
            unset($clauses[$skipped]);
        }

        if ([] === $clauses) {
            return;
        }

        // MariaDB refuses to change a column that a foreign key uses, even with foreign_key_checks off: drop the foreign keys
        // that touch a converted table, convert, and re-create them unchanged (same name, columns, ON DELETE/UPDATE rules).
        $foreignKeys = $this->foreignKeys(array_keys($clauses));

        foreach ($foreignKeys as $fk) {
            $this->addSql(\sprintf('ALTER TABLE %s DROP FOREIGN KEY %s', $this->quote($fk['table']), $this->quote($fk['name'])));
        }

        foreach ($clauses as $table => $modifications) {
            $this->addSql(\sprintf('ALTER TABLE %s %s', $this->quote($table), implode(', ', ['COLLATE ' . self::COLLATION, ...$modifications])));
        }

        foreach ($foreignKeys as $fk) {
            $this->addSql(\sprintf(
                'ALTER TABLE %s ADD CONSTRAINT %s FOREIGN KEY (%s) REFERENCES %s (%s) ON DELETE %s ON UPDATE %s',
                $this->quote($fk['table']),
                $this->quote($fk['name']),
                implode(', ', array_map($this->quote(...), $fk['columns'])),
                $this->quote($fk['referenced_table']),
                implode(', ', array_map($this->quote(...), $fk['referenced_columns'])),
                $fk['delete_rule'],
                $fk['update_rule'],
            ));
        }
    }

    public function down(Schema $schema): void
    {
        // The previous collation was the accidental server default, not a state to return to: nothing to undo.
    }

    /**
     * @param list<string> $tables
     *
     * @return list<array{table: string, name: string, columns: list<string>, referenced_table: string, referenced_columns: list<string>, delete_rule: string, update_rule: string}>
     */
    private function foreignKeys(array $tables): array
    {
        $rows = $this->connection->fetchAllAssociative(
            'SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.DELETE_RULE, r.UPDATE_RULE
             FROM information_schema.KEY_COLUMN_USAGE k
             JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.TABLE_SCHEMA AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
             WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME IS NOT NULL
             ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION',
        );
        $foreignKeys = [];

        foreach ($rows as $row) {
            if (!\in_array($row['TABLE_NAME'], $tables, true) && !\in_array($row['REFERENCED_TABLE_NAME'], $tables, true)) {
                continue;
            }
            $key = $row['TABLE_NAME'] . '.' . $row['CONSTRAINT_NAME'];
            $foreignKeys[$key] ??= ['table' => $row['TABLE_NAME'], 'name' => $row['CONSTRAINT_NAME'], 'columns' => [], 'referenced_table' => $row['REFERENCED_TABLE_NAME'], 'referenced_columns' => [], 'delete_rule' => $row['DELETE_RULE'], 'update_rule' => $row['UPDATE_RULE']];
            $foreignKeys[$key]['columns'][] = $row['COLUMN_NAME'];
            $foreignKeys[$key]['referenced_columns'][] = $row['REFERENCED_COLUMN_NAME'];
        }

        return array_values($foreignKeys);
    }

    /** @param array<string, mixed> $column */
    private function modifyClause(array $column): string
    {
        $this->abortIf('' !== $column['EXTRA'], \sprintf('Column %s.%s has extra attributes (%s); convert it by hand.', $column['TABLE_NAME'], $column['COLUMN_NAME'], $column['EXTRA']));

        $default = '';

        if (null !== $column['COLUMN_DEFAULT'] && 'NULL' !== $column['COLUMN_DEFAULT']) {
            $default = ' DEFAULT ' . $column['COLUMN_DEFAULT'];
        } elseif ('YES' === $column['IS_NULLABLE']) {
            $default = ' DEFAULT NULL';
        }
        $comment = '' === $column['COLUMN_COMMENT'] ? '' : ' COMMENT ' . $this->connection->quote($column['COLUMN_COMMENT']);

        return \sprintf(
            'MODIFY %s %s CHARACTER SET utf8mb4 COLLATE %s %s%s%s',
            $this->quote($column['COLUMN_NAME']),
            $column['COLUMN_TYPE'],
            self::COLLATION,
            'YES' === $column['IS_NULLABLE'] ? 'NULL' : 'NOT NULL',
            $default,
            $comment,
        );
    }

    private function quote(string $identifier): string
    {
        return '`' . str_replace('`', '``', $identifier) . '`';
    }
}
