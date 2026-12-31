<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261106000100 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Create media assets for the private image import and derivative pipeline.';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->addTable(
            Table::editor()->setUnquotedName('media_asset')->setColumns(
                Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
                Column::editor()->setUnquotedName('kind')->setTypeName(Types::STRING)->setLength(16)->create(),
                Column::editor()->setUnquotedName('asset_key')->setTypeName(Types::STRING)->setLength(100)->setNotNull(false)->create(),
                Column::editor()->setUnquotedName('alt')->setTypeName(Types::JSON)->create(),
                Column::editor()->setUnquotedName('title')->setTypeName(Types::JSON)->create(),
                Column::editor()->setUnquotedName('status')->setTypeName(Types::STRING)->setLength(16)->create(),
                Column::editor()->setUnquotedName('error_code')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create(),
                Column::editor()->setUnquotedName('width')->setTypeName(Types::INTEGER)->create(),
                Column::editor()->setUnquotedName('height')->setTypeName(Types::INTEGER)->create(),
                Column::editor()->setUnquotedName('variants')->setTypeName(Types::JSON)->create(),
                Column::editor()->setUnquotedName('version')->setTypeName(Types::INTEGER)->create(),
                Column::editor()->setUnquotedName('hash')->setTypeName(Types::STRING)->setLength(64)->create(),
            )->setIndexes(
                Index::editor()->setUnquotedName('uniq_media_asset_key')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('asset_key')->create(),
            )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->create(),
        )->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('media_asset')->create());
    }
}
