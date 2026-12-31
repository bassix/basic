<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261027000200 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Add the optional public website (https URL) to the operator.';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('operators', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('website')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('operators', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('website');
        })->create());
    }
}
