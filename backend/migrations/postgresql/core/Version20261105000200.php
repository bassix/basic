<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261105000200 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Staff accounts: when the person chose the admin language in the own profile; null follows the website (R-32-33).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('locale_chosen_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('locale_chosen_at');
        })->create());
    }
}
