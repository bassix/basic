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

final class Version20261113160000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Per-language publication states and immutable snapshots (#936, package 2); additive, no data written: a content without rows keeps its legacy state.';
    }

    public function up(Schema $schema): void
    {
        $states = Table::editor()->setUnquotedName('content_language_state')->setColumns(
            Column::editor()->setUnquotedName('content_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('locale')->setTypeName(Types::STRING)->setLength(5)->create(),
            Column::editor()->setUnquotedName('state')->setTypeName(Types::STRING)->setLength(11)->create(),
            Column::editor()->setUnquotedName('draft_snapshot_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('published_snapshot_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('publish_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('published_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('version')->setTypeName(Types::INTEGER)->create(),
        )->setIndexes(
            Index::editor()->setUnquotedName('idx_content_language_due')->setUnquotedColumnNames('state', 'publish_at')->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('content_id', 'locale')->create())->create();
        $snapshots = Table::editor()->setUnquotedName('content_snapshot')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('content_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('locale')->setTypeName(Types::STRING)->setLength(5)->create(),
            Column::editor()->setUnquotedName('kind')->setTypeName(Types::STRING)->setLength(9)->create(),
            Column::editor()->setUnquotedName('blocks')->setTypeName(Types::JSON)->create(),
            Column::editor()->setUnquotedName('title')->setTypeName(Types::STRING)->setLength(200)->create(),
            Column::editor()->setUnquotedName('slug')->setTypeName(Types::STRING)->setLength(160)->create(),
            Column::editor()->setUnquotedName('excerpt')->setTypeName(Types::STRING)->setLength(300)->create(),
            Column::editor()->setUnquotedName('body_markdown')->setTypeName(Types::TEXT)->create(),
            Column::editor()->setUnquotedName('seo_title')->setTypeName(Types::STRING)->setLength(200)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('meta_description')->setTypeName(Types::STRING)->setLength(160)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('noindex')->setTypeName(Types::BOOLEAN)->create(),
            Column::editor()->setUnquotedName('nofollow')->setTypeName(Types::BOOLEAN)->create(),
            Column::editor()->setUnquotedName('teaser_media_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('digest')->setTypeName(Types::STRING)->setLength(64)->create(),
            Column::editor()->setUnquotedName('created_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
            Column::editor()->setUnquotedName('created_by')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create(),
        )->setIndexes(
            Index::editor()->setUnquotedName('idx_content_snapshot_language')->setUnquotedColumnNames('content_id', 'locale', 'created_at')->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->create();
        $this->applySchema($schema, $schema->edit()->addTable($states)->addTable($snapshots)->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Snapshots are editorial content; restore them with the database backup.');
    }
}
