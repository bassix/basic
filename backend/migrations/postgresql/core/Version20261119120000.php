<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261119120000 extends SchemaMigration
{
    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->platform instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('operators', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('developer_company')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('developer_street')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('developer_postal_code')->setTypeName(Types::STRING)->setLength(32)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('developer_city')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('developer_country_code')->setTypeName(Types::STRING)->setLength(2)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('developer_phone')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('developer_email')->setTypeName(Types::STRING)->setLength(254)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('developer_url')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Developer credit must be preserved; restore a backup.');
    }
}
