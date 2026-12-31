<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261129133000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Store normalized translated block values for editorial search (#1907).';
    }

    public function up(Schema $schema): void
    {
        $schema = $schema->hasTable('content_block_text') ? $schema : $schema->edit()->addTable($this->sm->introspectTableByUnquotedName('content_block_text'))->create();
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('content_block_text', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('search_text')->setTypeName(Types::TEXT)->setDefaultValue('')->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $schema = $schema->hasTable('content_block_text') ? $schema : $schema->edit()->addTable($this->sm->introspectTableByUnquotedName('content_block_text'))->create();
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('content_block_text', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('search_text');
        })->create());
    }
}
