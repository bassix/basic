<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\ColumnEditor;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

// Harmless for the previous release: the column gets longer, from 10 to 16 characters.
final class Version20261201113000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Confirmed account address changes reuse purpose-bound one-time links.';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('invitation', static function (TableEditor $table): void {
                $table->modifyColumnByUnquotedName('purpose', static function (ColumnEditor $column): void {
                    $column->setLength(16);
                });
                $table->addColumn(Column::editor()
                    ->setUnquotedName('new_email')
                    ->setTypeName(Types::STRING)
                    ->setLength(254)
                    ->setNotNull(false)
                    ->create());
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
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('invitation', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('new_email');
                $table->dropColumnByUnquotedName('entry');
            })->create());
    }
}
