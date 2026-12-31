<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261126190000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Retain formerly public page and post addresses across renames and deletion (#1824).';
    }
    public function up(Schema $schema): void
    {
        $table = Table::editor()->setUnquotedName('public_address')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(64)->create(),
            Column::editor()->setUnquotedName('scope')->setTypeName(Types::STRING)->setLength(8)->create(),
            Column::editor()->setUnquotedName('locale')->setTypeName(Types::STRING)->setLength(2)->create(),
            Column::editor()->setUnquotedName('path')->setTypeName(Types::TEXT)->create(),
            Column::editor()->setUnquotedName('owner')->setTypeName(Types::STRING)->setLength(36)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create());
        $this->applySchema($schema, $schema->edit()->addTable($table->create())->create());
    }
    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('public_address')->create());
    }
}
