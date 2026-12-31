<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261110200000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Contact assignment, internal activities and reply author.';
    }

    public function up(Schema $schema): void
    {
        $activity = Table::editor()->setUnquotedName('contact_activity')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('contact_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('kind')->setTypeName(Types::STRING)->setLength(8)->create(),
            Column::editor()->setUnquotedName('message')->setTypeName(Types::TEXT)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('status')->setTypeName(Types::STRING)->setLength(8)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('author_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('created_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->setIndexes(Index::editor()->setUnquotedName('idx_contact_activity_parent')->setUnquotedColumnNames('contact_id', 'created_at')->create())->create();
        $target = $schema->edit()->modifyTableByUnquotedName('contact_request', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('assignee_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create());
            $table->addIndex(Index::editor()->setUnquotedName('idx_contact_assignee')->setUnquotedColumnNames('assignee_id')->create());
        })->modifyTableByUnquotedName('contact_reply', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('author_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create());
        })->addTable($activity)->create();
        $this->applySchema($schema, $target);
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Contact notes and authors must be restored with their paired backup or repaired forward.');
    }
}
