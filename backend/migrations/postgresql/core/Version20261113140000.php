<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261113140000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Content blocks (#936, package 1): ordered blocks per content with shared values and per-language values.';
    }

    public function up(Schema $schema): void
    {
        $blocks = Table::editor()->setUnquotedName('content_block')->setColumns(
            Column::editor()->setUnquotedName('block_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('content_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('position')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('type')->setTypeName(Types::STRING)->setLength(48)->create(),
            Column::editor()->setUnquotedName('type_version')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('shared')->setTypeName(Types::JSON)->create(),
            Column::editor()->setUnquotedName('omitted_in')->setTypeName(Types::JSON)->create(),
        )->setIndexes(
            Index::editor()->setUnquotedName('idx_content_block_content')->setUnquotedColumnNames('content_id', 'position')->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('block_id')->create())->create();
        $texts = Table::editor()->setUnquotedName('content_block_text')->setColumns(
            Column::editor()->setUnquotedName('block_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('locale')->setTypeName(Types::STRING)->setLength(5)->create(),
            Column::editor()->setUnquotedName('fields')->setTypeName(Types::JSON)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('block_id', 'locale')->create())->create();
        $this->applySchema($schema, $schema->edit()->addTable($blocks)->addTable($texts)->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Blocks are editorial content; restore them with the database backup.');
    }
}
