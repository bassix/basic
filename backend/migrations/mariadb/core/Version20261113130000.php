<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261113130000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Usage statistics (#973): daily counters per metric and bucket, aggregates only.';
    }

    public function up(Schema $schema): void
    {
        // `bucket` and `hits` instead of `key` and `value`, which are keywords on MariaDB and PostgreSQL.
        $daily = Table::editor()->setUnquotedName('insights_daily')->setColumns(
            Column::editor()->setUnquotedName('day')->setTypeName(Types::STRING)->setLength(10)->create(),
            Column::editor()->setUnquotedName('metric')->setTypeName(Types::STRING)->setLength(16)->create(),
            Column::editor()->setUnquotedName('bucket')->setTypeName(Types::STRING)->setLength(200)->create(),
            Column::editor()->setUnquotedName('hits')->setTypeName(Types::INTEGER)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('day', 'metric', 'bucket')->create())->create();
        $this->applySchema($schema, $schema->edit()->addTable($daily)->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Usage statistics are aggregates without a source; restore them with the database backup.');
    }
}
