<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261201003000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Customer registration policy, origin and automatic trash marker.';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('settings', static function (TableEditor $table): void {
                $registration = Column::editor()
                    ->setUnquotedName('registration')
                    ->setTypeName(Types::STRING)
                    ->setLength(10)
                    ->setDefaultValue('invitation')
                    ->create();
                $table->addColumn($registration);
            })
            ->modifyTableByUnquotedName('password_reset_request', static function (TableEditor $table): void {
                $table->addColumn(Column::editor()->setUnquotedName('entry')->setTypeName(Types::STRING)->setLength(7)->setDefaultValue('admin')->create());
            })
            ->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
                $table->addColumn(Column::editor()->setUnquotedName('registered_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create());
                $table->addColumn(Column::editor()->setUnquotedName('registration_expired')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
            })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('settings', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('registration');
            })
            ->modifyTableByUnquotedName('password_reset_request', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('entry');
            })
            ->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('registered_at');
                $table->dropColumnByUnquotedName('registration_expired');
            })->create());
    }
}
