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
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261116100000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Newsletter lists, memberships, segments and the target of a campaign (newsletter package 5, #1326).';
    }

    public function up(Schema $schema): void
    {
        $lists = Table::editor()->setUnquotedName('newsletter_list')->setColumns(
            self::string('id', 36),
            self::string('list_key', 40),
            Column::editor()->setUnquotedName('names')->setTypeName(Types::JSON)->create(),
            Column::editor()->setUnquotedName('is_public')->setTypeName(Types::BOOLEAN)->create(),
            self::time('created_at'),
        )->setPrimaryKeyConstraint(self::key('id'))->setIndexes(
            Index::editor()->setUnquotedName('uniq_newsletter_list_key')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('list_key')->create(),
        )->create();
        $members = Table::editor()->setUnquotedName('newsletter_list_member')->setColumns(
            self::string('id', 36),
            self::string('list_id', 36),
            self::string('subscriber_id', 36),
            self::time('created_at'),
        )->setPrimaryKeyConstraint(self::key('id'))->setIndexes(
            Index::editor()->setUnquotedName('uniq_newsletter_list_member')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('list_id', 'subscriber_id')->create(),
            Index::editor()->setUnquotedName('idx_newsletter_list_member_subscriber')->setUnquotedColumnNames('subscriber_id')->create(),
        )->create();
        $segments = Table::editor()->setUnquotedName('newsletter_segment')->setColumns(
            self::string('id', 36),
            self::string('name', 120),
            Column::editor()->setUnquotedName('criteria')->setTypeName(Types::JSON)->create(),
            self::time('created_at'),
        )->setPrimaryKeyConstraint(self::key('id'))->create();
        $this->applySchema($schema, $schema->edit()->addTable($lists)->addTable($members)->addTable($segments)
            ->modifyTableByUnquotedName('newsletter_campaign', static function (TableEditor $table): void {
                // Null is "all confirmed subscribers of the campaign languages", what every campaign did before lists existed.
                $table->addColumn(Column::editor()->setUnquotedName('target')->setTypeName(Types::JSON)->setNotNull(false)->create());
            })->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Lists, memberships and campaign targets are operational records; restore them with the database backup.');
    }

    /** @param non-empty-string $name */
    private static function string(string $name, int $length): Column
    {
        return Column::editor()->setUnquotedName($name)->setTypeName(Types::STRING)->setLength($length)->create();
    }

    /** @param non-empty-string $name */
    private static function time(string $name): Column
    {
        return Column::editor()->setUnquotedName($name)->setTypeName(Types::DATETIME_IMMUTABLE)->create();
    }

    /** @param non-empty-string $column */
    private static function key(string $column): PrimaryKeyConstraint
    {
        return PrimaryKeyConstraint::editor()->setUnquotedColumnNames($column)->create();
    }
}
