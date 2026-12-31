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

final class Version20261114100000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Delivery reports, the suppression list, the bounce mailbox cursor and the newsletter hold (newsletter package 1, #1246).';
    }

    public function up(Schema $schema): void
    {

        $reports = Table::editor()->setUnquotedName('mail_delivery_report')->setColumns(
            self::string('id', 36),
            self::string('report_hash', 64),
            self::string('intent_id', 36),
            self::string('address', 254),
            self::string('outcome', 16),
            self::string('status_code', 16),
            self::time('received_at'),
        )->setPrimaryKeyConstraint(self::key('id'))->setIndexes(
            Index::editor()->setUnquotedName('uniq_mail_delivery_report_hash')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('report_hash')->create(),
            Index::editor()->setUnquotedName('idx_mail_delivery_report_address')->setUnquotedColumnNames('address', 'received_at')->create(),
            Index::editor()->setUnquotedName('idx_mail_delivery_report_received')->setUnquotedColumnNames('received_at')->create(),
        )->create();
        $suppressions = Table::editor()->setUnquotedName('mail_suppression')->setColumns(
            self::string('id', 36),
            self::string('address', 254),
            self::string('reason', 32),
            self::string('status_code', 16),
            self::time('created_at'),
            self::time('lifted_at', true),
            self::string('lifted_by', 64, true),
        )->setPrimaryKeyConstraint(self::key('id'))->setIndexes(
            Index::editor()->setUnquotedName('idx_mail_suppression_address')->setUnquotedColumnNames('address', 'lifted_at')->create(),
        )->create();
        $cursors = Table::editor()->setUnquotedName('mail_bounce_cursor')->setColumns(
            self::string('source_key', 64),
            Column::editor()->setUnquotedName('uid_validity')->setTypeName(Types::BIGINT)->create(),
            Column::editor()->setUnquotedName('last_uid')->setTypeName(Types::BIGINT)->create(),
            self::time('updated_at'),
        )->setPrimaryKeyConstraint(self::key('source_key'))->create();
        $hold = Table::editor()->setUnquotedName('mail_newsletter_hold')->setColumns(
            self::string('id', 16),
            Column::editor()->setUnquotedName('held')->setTypeName(Types::BOOLEAN)->create(),
            self::time('held_at', true),
            self::time('resumed_at', true),
        )->setPrimaryKeyConstraint(self::key('id'))->create();
        $this->applySchema($schema, $schema->edit()->addTable($reports)->addTable($suppressions)->addTable($cursors)->addTable($hold)->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Delivery evidence and suppressions are operational state; restore them with the database backup.');
    }

    /** @param non-empty-string $name */
    private static function string(string $name, int $length, bool $null = false): Column
    {
        return Column::editor()->setUnquotedName($name)->setTypeName(Types::STRING)->setLength($length)->setNotNull(!$null)->create();
    }

    /** @param non-empty-string $name */
    private static function time(string $name, bool $null = false): Column
    {
        return Column::editor()->setUnquotedName($name)->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(!$null)->create();
    }

    /** @param non-empty-string $column */
    private static function key(string $column): PrimaryKeyConstraint
    {
        return PrimaryKeyConstraint::editor()->setUnquotedColumnNames($column)->create();
    }
}
