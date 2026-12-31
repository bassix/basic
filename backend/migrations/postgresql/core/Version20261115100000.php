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

final class Version20261115100000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Newsletter campaigns and the record of the subscribers selected for them (newsletter package 4, #1249).';
    }

    public function up(Schema $schema): void
    {
        $campaigns = Table::editor()->setUnquotedName('newsletter_campaign')->setColumns(
            self::string('id', 36),
            self::string('name', 120),
            Column::editor()->setUnquotedName('content')->setTypeName(Types::JSON)->create(),
            self::string('status', 12),
            Column::editor()->setUnquotedName('version')->setTypeName(Types::INTEGER)->setDefaultValue(1)->create(),
            self::time('scheduled_at', true),
            Column::editor()->setUnquotedName('expected_recipients')->setTypeName(Types::INTEGER)->create(),
            self::time('started_at', true),
            self::time('finished_at', true),
            self::string('cursor_id', 36),
            Column::editor()->setUnquotedName('skipped')->setTypeName(Types::INTEGER)->create(),
            self::string('paused_reason', 24, true),
            self::string('tested_hash', 64, true),
            self::time('tested_at', true),
            self::string('scheduled_by', 64, true),
            self::string('created_by', 64),
            self::time('created_at'),
            self::time('updated_at'),
        )->setPrimaryKeyConstraint(self::key('id'))->setIndexes(
            Index::editor()->setUnquotedName('idx_newsletter_campaign_status')->setUnquotedColumnNames('status', 'scheduled_at')->create(),
            Index::editor()->setUnquotedName('idx_newsletter_campaign_created')->setUnquotedColumnNames('created_at')->create(),
        )->create();
        $recipients = Table::editor()->setUnquotedName('newsletter_campaign_recipient')->setColumns(
            self::string('id', 36),
            self::string('campaign_id', 36),
            self::string('subscriber_id', 36),
            self::string('ref', 36),
            self::time('created_at'),
        )->setPrimaryKeyConstraint(self::key('id'))->setIndexes(
            Index::editor()->setUnquotedName('uniq_newsletter_campaign_recipient')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('campaign_id', 'subscriber_id')->create(),
            Index::editor()->setUnquotedName('uniq_newsletter_campaign_recipient_ref')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('ref')->create(),
            Index::editor()->setUnquotedName('idx_newsletter_campaign_recipient_subscriber')->setUnquotedColumnNames('subscriber_id')->create(),
            Index::editor()->setUnquotedName('idx_newsletter_campaign_recipient_created')->setUnquotedColumnNames('campaign_id', 'created_at')->create(),
        )->create();
        $this->applySchema($schema, $schema->edit()->addTable($campaigns)->addTable($recipients)->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Campaigns are operational records (the send evidence); restore them with the database backup.');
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
