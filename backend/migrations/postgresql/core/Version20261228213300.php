<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261228213300 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Record the optional importing module on media assets (#2133).';
    }

    public function up(Schema $schema): void
    {
        if ($schema->getTable('media_asset')->hasColumn('origin')) {
            return;
        }

        $editor = $schema->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('origin')->setTypeName(Types::STRING)->setLength(32)->setNotNull(false)->create());
        });
        $this->applySchema($schema, $editor->create());
    }

    public function down(Schema $schema): void
    {
        if (!$schema->getTable('media_asset')->hasColumn('origin')) {
            return;
        }

        $editor = $schema->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('origin');
        });
        $this->applySchema($schema, $editor->create());
    }
}
