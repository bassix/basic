<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261126234600 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Preserve the prior state for explicit account reactivation.';
    }
    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof AbstractMySQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('deactivated_from')->setTypeName(Types::STRING)->setLength(11)->setNotNull(false)->create());
        })->create());
    }
    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('deactivated_from');
        })->create());
    }
}
