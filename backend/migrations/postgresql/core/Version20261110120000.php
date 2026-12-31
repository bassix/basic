<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261110120000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Store immutable mail evidence, independent Sent jobs, and account policy.';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $editor = $schema->edit();
        $editor->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('snapshot_sha256')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('snapshot_sidecar_sha256')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('snapshot_size')->setTypeName(Types::INTEGER)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('snapshot_path')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('content_pruned_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('message_id')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('subject')->setTypeName(Types::STRING)->setLength(200)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('resend_of')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('in_reply_to')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create());
        });
        $editor->modifyTableByUnquotedName('mail_account', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('reply_mode')->setTypeName(Types::STRING)->setLength(16)->setDefaultValue('allowed')->create());
            $table->addColumn(Column::editor()->setUnquotedName('copy_mode')->setTypeName(Types::STRING)->setLength(16)->setDefaultValue('none')->create());
            $table->addColumn(Column::editor()->setUnquotedName('sent_folder')->setTypeName(Types::STRING)->setLength(255)->setDefaultValue('')->create());
            $table->addColumn(Column::editor()->setUnquotedName('paused')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('signature')->setTypeName(Types::JSON)->setDefaultValue('{}')->create());
        });
        $editor->addTable(Table::editor()->setUnquotedName('mail_archive')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('intent_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('account_id')->setTypeName(Types::STRING)->setLength(16)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('account_version')->setTypeName(Types::INTEGER)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('imap_fingerprint')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('folder')->setTypeName(Types::STRING)->setLength(255)->create(),
            Column::editor()->setUnquotedName('message_id')->setTypeName(Types::STRING)->setLength(255)->create(),
            Column::editor()->setUnquotedName('message_date')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
            Column::editor()->setUnquotedName('created_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
            Column::editor()->setUnquotedName('status')->setTypeName(Types::STRING)->setLength(16)->create(),
            Column::editor()->setUnquotedName('attempts')->setTypeName(Types::SMALLINT)->create(),
            Column::editor()->setUnquotedName('append_attempts')->setTypeName(Types::SMALLINT)->create(),
            Column::editor()->setUnquotedName('takeovers')->setTypeName(Types::SMALLINT)->create(),
            Column::editor()->setUnquotedName('claimed_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('claimed_by')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('uid_validity')->setTypeName(Types::INTEGER)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('uid')->setTypeName(Types::INTEGER)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('failure_reason')->setTypeName(Types::STRING)->setLength(100)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('stored_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->setIndexes(
            Index::editor()->setUnquotedName('idx_mail_archive_status')->setUnquotedColumnNames('status')->create(),
        )->create());
        $editor->addTable(Table::editor()->setUnquotedName('mail_event')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('intent_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('dimension')->setTypeName(Types::STRING)->setLength(16)->create(),
            Column::editor()->setUnquotedName('state')->setTypeName(Types::STRING)->setLength(16)->create(),
            Column::editor()->setUnquotedName('at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
            Column::editor()->setUnquotedName('reason')->setTypeName(Types::STRING)->setLength(100)->setNotNull(false)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->setIndexes(
            Index::editor()->setUnquotedName('idx_mail_event_intent')->setUnquotedColumnNames('intent_id', 'at')->create(),
        )->create());
        $this->applySchema($schema, $editor->create());
    }

    public function down(Schema $schema): void
    {
        $editor = $schema->edit();
        $editor->dropTableByUnquotedName('mail_event');
        $editor->dropTableByUnquotedName('mail_archive');
        $editor->modifyTableByUnquotedName('mail_account', static function (TableEditor $table): void {
            foreach (['signature', 'paused', 'sent_folder', 'copy_mode', 'reply_mode'] as $name) {
                $table->dropColumnByUnquotedName($name);
            }
        });
        $editor->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
            foreach (['in_reply_to', 'resend_of', 'subject', 'message_id', 'content_pruned_at', 'snapshot_path', 'snapshot_size', 'snapshot_sidecar_sha256', 'snapshot_sha256'] as $name) {
                $table->dropColumnByUnquotedName($name);
            }
        });
        $this->applySchema($schema, $editor->create());
    }
}
