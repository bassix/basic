<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261126234500 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Preserve the prior state of accounts moved to the trash.';
    }
    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof AbstractMySQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('prior_status')->setTypeName(Types::STRING)->setLength(11)->setNotNull(false)->create());
        })->create());
    }
    public function down(Schema $schema): void
    {
        $this->abortIf((int) $this->connection->fetchOne("SELECT COUNT(*) FROM app_user WHERE status = 'trash'") > 0, 'Restore or permanently delete trashed accounts before rolling back their undo state.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('prior_status');
        })->create());
    }
}
