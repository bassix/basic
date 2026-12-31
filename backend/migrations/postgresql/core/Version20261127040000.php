<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;

final class Version20261127040000 extends SchemaMigration
{
    private const array INDEXES = ['idx_user_state_name' => ['status', 'display_name', 'id'], 'idx_user_name' => ['display_name', 'id'], 'idx_user_created' => ['created_at', 'id'], 'idx_user_last_login' => ['last_login_at', 'id']];

    public function getDescription(): string
    {
        return 'Indexes for the bounded staff directory and its status views.';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
            foreach (self::INDEXES as $name => $columns) {
                $table->addIndex(Index::editor()->setUnquotedName($name)->setUnquotedColumnNames(...$columns)->create());
            }
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
            foreach (array_keys(self::INDEXES) as $name) {
                $table->dropIndexByUnquotedName($name);
            }
        })->create());
    }
}
