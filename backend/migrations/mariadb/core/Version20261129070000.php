<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;

final class Version20261129070000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Index visible menu entries independently of hidden posts (#1899).';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('navigation_entry', static function (TableEditor $table): void {
            $table->addIndex(Index::editor()->setUnquotedName('idx_nav_visible')->setUnquotedColumnNames('visible', 'id')->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('navigation_entry', static function (TableEditor $table): void {
            $table->dropIndexByUnquotedName('idx_nav_visible');
        })->create());
    }
}
