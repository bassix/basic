<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261025000100 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Create greeting names and the Symfony Doctrine lock store.';
    }

    /** lock_keys is also created on first use by symfony/lock's DBAL store (a worker may run before the migration, #114): same columns, idempotent here. */
    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof MariaDBPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->addTable(
            Table::editor()
                ->setUnquotedName('greeting_names')
                ->setColumns(
                    Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
                    Column::editor()->setUnquotedName('name')->setTypeName(Types::STRING)->setLength(12)->create(),
                )
                ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
                ->setOptions(['charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci', 'engine' => 'InnoDB'])
                ->create(),
        )->create());
        // SQL: lock_keys stays plain SQL. CREATE TABLE IF NOT EXISTS is idempotent against symfony/lock's own creation, which the schema API cannot express, and schema_filter hides the table from $schema.
        $this->addSql('CREATE TABLE IF NOT EXISTS lock_keys (key_id VARCHAR(64) NOT NULL, key_token VARCHAR(44) NOT NULL, key_expiration INT UNSIGNED NOT NULL, PRIMARY KEY (key_id)) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE = InnoDB');
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('greeting_names')->create());
        // SQL: lock_keys is invisible to $schema (schema_filter), so the schema API could not drop it.
        $this->addSql('DROP TABLE lock_keys');
    }
}
