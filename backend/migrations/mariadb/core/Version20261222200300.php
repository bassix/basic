<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261222200300 extends SchemaMigration
{
    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('reset_mail_record', static function (TableEditor $table): void {
                $table->addColumn(Column::editor()
                    ->setUnquotedName('entry')
                    ->setTypeName(Types::STRING)
                    ->setLength(7)
                    ->setDefaultValue('admin')
                    ->create());
            })->create());
    }

    public function down(Schema $schema): void
    {
        $this->abortIf(false !== $this->connection->fetchOne("SELECT 1 FROM reset_mail_record WHERE entry = 'account' LIMIT 1"), 'Customer account mail still exists.');
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('reset_mail_record', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('entry');
            })->create());
    }
}
