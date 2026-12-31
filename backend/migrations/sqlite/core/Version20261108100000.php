<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261108100000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Operator-managed navigation content using the shared nav:main tree (#774).';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->addTable(Table::editor()->setUnquotedName('navigation_entry')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('labels')->setTypeName(Types::JSON)->create(),
            Column::editor()->setUnquotedName('target_type')->setTypeName(Types::STRING)->setLength(16)->create(),
            Column::editor()->setUnquotedName('target_value')->setTypeName(Types::STRING)->setLength(2048)->create(),
            Column::editor()->setUnquotedName('visible')->setTypeName(Types::BOOLEAN)->create(),
            Column::editor()->setUnquotedName('new_tab')->setTypeName(Types::BOOLEAN)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->create())->create());
    }

    public function down(Schema $schema): void
    {
        // SQL: remove this consumer's structural rows before dropping its content; other trees are preserved.
        $this->addSql('UPDATE tree_node SET parent_id = NULL WHERE tree_key = ?', ['nav:main']);
        $this->addSql('DELETE FROM tree_node WHERE tree_key = ?', ['nav:main']);
        $this->addSql('DELETE FROM tree_key WHERE tree_key = ?', ['nav:main']);
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('navigation_entry')->create());
    }
}
