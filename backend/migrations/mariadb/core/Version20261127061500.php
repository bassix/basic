<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261127061500 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Retain the former folder name when media folders are removed.';
    }
    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('former_folder_name')->setTypeName(Types::STRING)->setLength(100)->setNotNull(false)->create());
        })->create());
    }
    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('former_folder_name');
        })->create());
    }
}
