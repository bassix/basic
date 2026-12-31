<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261113180000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Content model switch and upgrade ledger (#936, package 6); an installation that already has pages stays on Markdown until `app:content:upgrade --commit`.';
    }

    public function up(Schema $schema): void
    {
        $settings = Table::editor()->setUnquotedName('content_setting')->setColumns(
            Column::editor()->setUnquotedName('name')->setTypeName(Types::STRING)->setLength(40)->create(),
            Column::editor()->setUnquotedName('value')->setTypeName(Types::STRING)->setLength(255)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('name')->create())->create();
        $items = Table::editor()->setUnquotedName('content_upgrade_item')->setColumns(
            Column::editor()->setUnquotedName('content_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('fingerprint')->setTypeName(Types::STRING)->setLength(64)->create(),
            Column::editor()->setUnquotedName('blocks')->setTypeName(Types::BOOLEAN)->create(),
            Column::editor()->setUnquotedName('states')->setTypeName(Types::BOOLEAN)->create(),
            Column::editor()->setUnquotedName('blocks_digest')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('states_digest')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('content_id')->create())->create();
        $this->applySchema($schema, $schema->edit()->addTable($settings)->addTable($items)->create());
        $this->seedModel();
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('The content model switch is operational state; restore it with the database backup.');
    }

    private function seedModel(): void
    {
        // SQL: an installation that already has pages keeps rendering Markdown until the operator commits the upgrade; a fresh one has no row and defaults to blocks.
        $this->addSql("INSERT INTO content_setting (name, value) SELECT 'content.model', 'markdown' FROM blog_post WHERE kind = 'page' LIMIT 1");
    }
}
