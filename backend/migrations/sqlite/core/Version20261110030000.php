<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261110030000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Track bounded image regeneration separately from usable current previews.';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('regeneration')->setTypeName(Types::JSON)->setNotNull(false)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('regeneration');
        })->create());
    }
}
