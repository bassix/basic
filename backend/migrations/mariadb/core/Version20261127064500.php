<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Schema\UniqueConstraint;
use Doctrine\DBAL\Types\Types;

final class Version20261127064500 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Revocable signed-in devices and operator remember-me duration.';
    }
    public function up(Schema $schema): void
    {
        $table = Table::editor()->setUnquotedName('remember_device')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('user_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('label')->setTypeName(Types::STRING)->setLength(80)->create(),
            Column::editor()->setUnquotedName('created_at')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('last_used_at')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('expires_at')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('security_version')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('series')->setTypeName(Types::STRING)->setLength(88)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('validator_hash')->setTypeName(Types::STRING)->setLength(129)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('token_used_at')->setTypeName(Types::INTEGER)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('remember_until')->setTypeName(Types::INTEGER)->setNotNull(false)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->setIndexes(Index::editor()->setUnquotedName('idx_device_user')->setUnquotedColumnNames('user_id', 'expires_at')->create())
            ->setUniqueConstraints(UniqueConstraint::editor()->setUnquotedName('uniq_device_series')->setUnquotedColumnNames('series')->create())->create();
        $this->applySchema($schema, $schema->edit()->addTable($table)->modifyTableByUnquotedName('settings', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('remember_days')->setTypeName(Types::INTEGER)->setDefaultValue(14)->create());
        })->create());
    }
    public function down(Schema $schema): void
    {
        // SQL: removing device revocation must never revive a session whose device was ended.
        $this->addSql('DELETE FROM app_session');
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('remember_device')->modifyTableByUnquotedName('settings', static function (TableEditor $table): void { $table->dropColumnByUnquotedName('remember_days'); })->create());
    }
}
