<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\SchemaDiff;
use Doctrine\DBAL\Schema\Table;
use Doctrine\Migrations\AbstractMigration;

/**
 * Base class of migrations that describe an ordinary structure change with the DBAL schema editor (backend skill,
 * "Migrations").
 *
 * Since DBAL 4.5 the Schema object handed to up() and down() can only be changed with deprecated methods, and doctrine/migrations
 * 3.9 diffs that very object after the method returns. Way B (decision E10, plan 5.8): the migration builds the target state
 * with Schema::edit(), applySchema() compares it with the current one and emits the platform's statements through addSql().
 * The statements appear in the order of the calls, so a backfill with addSql() after applySchema() sees the new columns.
 * This class is the single place to change once doctrine/migrations supports the editor natively.
 */
abstract class SchemaMigration extends AbstractMigration
{
    /** Emits the statements that turn $from into $to; both come from the editor, $from is the Schema passed to up() or down(). */
    final protected function applySchema(Schema $from, Schema $to): void
    {
        $diff = $this->withDefaultTableOptions($this->sm->createComparator()->compareSchemas($from, $to));

        foreach ($this->platform->getAlterSchemaSQL($diff) as $sql) {
            $this->addSql($sql);
        }
    }

    /**
     * Tables built with the editor never receive the connection's defaultTableOptions (charset, collation; doctrine.yaml, #1011), so
     * on MariaDB they would inherit the server default (#1107). Created tables get them unless they set their own; altered tables
     * and other platforms are left untouched.
     */
    private function withDefaultTableOptions(SchemaDiff $diff): SchemaDiff
    {
        $defaults = $this->sm->createSchemaConfig()->getDefaultTableOptions();

        if ([] === $defaults || !$this->platform instanceof AbstractMySQLPlatform) {
            return $diff;
        }

        return new SchemaDiff(
            $diff->getCreatedSchemas(),
            $diff->getDroppedSchemas(),
            array_map(static fn (Table $table): Table => $table->edit()->setOptions($table->getOptions() + $defaults)->create(), $diff->getCreatedTables()),
            $diff->getAlteredTables(),
            $diff->getDroppedTables(),
            $diff->getCreatedSequences(),
            $diff->getAlteredSequences(),
            $diff->getDroppedSequences(),
        );
    }
}
