<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261201150000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Remember the sign-in entry so ending customer access preserves staff devices.';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('remember_device', static function (TableEditor $table): void {
                $table->addColumn(Column::editor()
                    ->setUnquotedName('entry')
                    ->setTypeName(Types::STRING)
                    ->setLength(7)
                    ->setDefaultValue('admin')
                    ->create());
            })->create());
        // SQL: customer-only devices predate the entry column; legacy mixed devices fail closed as customer devices.
        $this->addSql("UPDATE remember_device SET entry = 'account' WHERE user_id IN ("
            . "SELECT id FROM app_user WHERE CAST(profiles AS TEXT) LIKE '%ROLE_CUSTOMER%')");
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('remember_device', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('entry');
            })->create());
    }
}
