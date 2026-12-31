<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\ForeignKeyConstraint;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261107120645 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Reusable hybrid nested-set trees with transactional revisions (#758, #773).';
    }

    public function up(Schema $schema): void
    {
        $keys = Table::editor()->setUnquotedName('tree_key')->setColumns(
            Column::editor()->setUnquotedName('tree_key')->setTypeName(Types::STRING)->setLength(64)->create(),
            Column::editor()->setUnquotedName('revision')->setTypeName(Types::INTEGER)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('tree_key')->create())->create();
        $nodes = Table::editor()->setUnquotedName('tree_node')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('tree_key')->setTypeName(Types::STRING)->setLength(64)->create(),
            Column::editor()->setUnquotedName('parent_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('sort_order')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('lft')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('rgt')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('depth')->setTypeName(Types::INTEGER)->create(),
        )->setIndexes(
            Index::editor()->setUnquotedName('idx_tree_lft')->setUnquotedColumnNames('tree_key', 'lft')->create(),
            Index::editor()->setUnquotedName('idx_tree_siblings')->setUnquotedColumnNames('tree_key', 'parent_id', 'sort_order', 'id')->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->setForeignKeyConstraints(
            ForeignKeyConstraint::editor()->setUnquotedName('fk_tree_key')->setUnquotedReferencingColumnNames('tree_key')->setUnquotedReferencedTableName('tree_key')->setUnquotedReferencedColumnNames('tree_key')->create(),
            ForeignKeyConstraint::editor()->setUnquotedName('fk_tree_parent')->setUnquotedReferencingColumnNames('parent_id')->setUnquotedReferencedTableName('tree_node')->setUnquotedReferencedColumnNames('id')->create(),
        )->create();
        $this->applySchema($schema, $schema->edit()->addTable($keys)->addTable($nodes)->create());
    }

    public function down(Schema $schema): void
    {
        // SQL: these new module tables are being removed; empty nodes before SQLite drops the referenced key table.
        $this->addSql('DELETE FROM tree_node');
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('tree_node')->dropTableByUnquotedName('tree_key')->create());
    }
}
