<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261119000100 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Persist operator module choices and preserve installations with newsletter or statistics data (#1487).';
    }

    public function up(Schema $schema): void
    {
        $table = Table::editor()->setUnquotedName('module_state')->setColumns(
            Column::editor()->setUnquotedName('module_id')->setTypeName(Types::STRING)->setLength(32)->create(),
            Column::editor()->setUnquotedName('active')->setTypeName(Types::BOOLEAN)->create(),
            Column::editor()->setUnquotedName('updated_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('module_id')->create())->create();
        $this->applySchema($schema, $schema->edit()->addTable($table)->create());
        // SQL: preserve existing module use; empty installations retain the manifest defaults without operator rows.
        $this->addSql("INSERT INTO module_state (module_id, active, updated_at) SELECT 'newsletter', TRUE, CURRENT_TIMESTAMP WHERE EXISTS (SELECT 1 FROM newsletter_subscriber)");
        // SQL: insights_daily is the usage aggregate store on all three engines.
        $this->addSql("INSERT INTO module_state (module_id, active, updated_at) SELECT 'statistics', TRUE, CURRENT_TIMESTAMP WHERE EXISTS (SELECT 1 FROM insights_daily)");
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Operator choices must survive upgrades; restore the database backup.');
    }
}
