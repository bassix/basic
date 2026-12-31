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

final class Version20261114103600 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Newsletter subscribers, the append-only consent records and the erasure hashes (newsletter package 2, #1247).';
    }

    public function up(Schema $schema): void
    {
        $subscribers = Table::editor()->setUnquotedName('newsletter_subscriber')->setColumns(
            self::string('id', 36),
            self::string('email', 254),
            self::string('locale', 5),
            self::string('text_version', 64),
            self::string('status', 12),
            self::string('confirm_hash', 64, true),
            self::time('confirm_expires_at', true),
            self::time('confirm_mailed_at', true),
            self::time('confirmed_at', true),
            self::time('unsubscribed_at', true),
            Column::editor()->setUnquotedName('mails_sent')->setTypeName(Types::INTEGER)->create(),
            self::time('created_at'),
        )->setPrimaryKeyConstraint(self::key('id'))->setIndexes(
            Index::editor()->setUnquotedName('uniq_newsletter_subscriber_email')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('email')->create(),
            Index::editor()->setUnquotedName('idx_newsletter_subscriber_confirm')->setUnquotedColumnNames('confirm_hash')->create(),
            Index::editor()->setUnquotedName('idx_newsletter_subscriber_pending')->setUnquotedColumnNames('status', 'confirm_mailed_at')->create(),
        )->create();
        $consents = Table::editor()->setUnquotedName('newsletter_consent')->setColumns(
            self::string('id', 36),
            self::string('subscriber_id', 36),
            self::string('purpose', 16),
            self::string('event', 12),
            self::string('text_version', 64),
            self::string('locale', 5),
            self::string('source', 12),
            self::time('occurred_at'),
        )->setPrimaryKeyConstraint(self::key('id'))->setIndexes(
            Index::editor()->setUnquotedName('idx_newsletter_consent_subscriber')->setUnquotedColumnNames('subscriber_id', 'occurred_at')->create(),
        )->create();
        $erasures = Table::editor()->setUnquotedName('newsletter_erasure')->setColumns(
            self::string('address_hash', 64),
            self::time('erased_at'),
        )->setPrimaryKeyConstraint(self::key('address_hash'))->create();
        $this->applySchema($schema, $schema->edit()->addTable($subscribers)->addTable($consents)->addTable($erasures)->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Consent records are evidence; restore them with the database backup.');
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
