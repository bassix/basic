<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261129160000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Store normalized content names for identical Unicode search on all engines (#1910).';
    }

    public function up(Schema $schema): void
    {
        $schema = $schema->hasTable('content') ? $schema : $schema->edit()->addTable($this->sm->introspectTableByUnquotedName('content'))->create();
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('content', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('search_name')->setTypeName(Types::TEXT)->setDefaultValue('')->create());
        })->create());

        foreach ($this->connection->fetchAllAssociative('SELECT id,name FROM content') as $row) {
            // SQL: normalize in PHP, since SQLite LOWER folds only ASCII.
            $this->addSql('UPDATE content SET search_name = ? WHERE id = ?', [mb_strtolower((string) $row['name'], 'UTF-8'), $row['id']], [Types::STRING, Types::STRING]);
        }
    }

    public function down(Schema $schema): void
    {
        $schema = $schema->hasTable('content') ? $schema : $schema->edit()->addTable($this->sm->introspectTableByUnquotedName('content'))->create();
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('content', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('search_name');
        })->create());
    }
}
