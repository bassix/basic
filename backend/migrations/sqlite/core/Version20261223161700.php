<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261223161700 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Keep the live UID and recover recent replies with a separate cursor.';
    }

    public function up(Schema $schema): void
    {
        // MariaDB commits each table alteration separately. A retry may find completed tables.
        $target = $schema->edit()->modifyTableByUnquotedName('contact_import_cursor', static function (TableEditor $table) use ($schema): void {
            $existing = $schema->getTable('contact_import_cursor');

            if (!$existing->hasColumn('mailbox_unavailable')) {
                $table->addColumn(Column::editor()->setUnquotedName('mailbox_unavailable')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
            }

            if (!$existing->hasColumn('history_uid')) {
                $table->addColumn(Column::editor()->setUnquotedName('history_uid')->setTypeName(Types::BIGINT)->setDefaultValue(0)->create());
            }

            if (!$existing->hasColumn('history_end')) {
                $table->addColumn(Column::editor()->setUnquotedName('history_end')->setTypeName(Types::BIGINT)->setDefaultValue(0)->create());
            }

            if (!$existing->hasColumn('has_more')) {
                $table->addColumn(Column::editor()->setUnquotedName('has_more')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
            }

            if (!$existing->hasColumn('history_failed')) {
                $table->addColumn(Column::editor()->setUnquotedName('history_failed')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
            }

            if (!$existing->hasColumn('pending')) {
                $table->addColumn(Column::editor()->setUnquotedName('pending')->setTypeName(Types::STRING)->setLength(32)->setNotNull(false)->create());
            }

            if (!$existing->hasColumn('history_pending')) {
                $table->addColumn(Column::editor()->setUnquotedName('history_pending')->setTypeName(Types::STRING)->setLength(32)->setNotNull(false)->create());
            }
        })->modifyTableByUnquotedName('contact_request', static function (TableEditor $table) use ($schema): void {
            $existing = $schema->getTable('contact_request');

            if (!$existing->hasColumn('unread_reply')) {
                $table->addColumn(Column::editor()->setUnquotedName('unread_reply')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
            }

            if (!$existing->hasColumn('reply_warning')) {
                $table->addColumn(Column::editor()->setUnquotedName('reply_warning')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
            }

            if (!$existing->hasColumn('reply_updated_at')) {
                $table->addColumn(Column::editor()->setUnquotedName('reply_updated_at')->setTypeName(Types::STRING)->setLength(27)->setNotNull(false)->create());
            }
        })->modifyTableByUnquotedName('contact_reply', static function (TableEditor $table) use ($schema): void {
            $existing = $schema->getTable('contact_reply');

            if (!$existing->hasColumn('attachments')) {
                $table->addColumn(Column::editor()->setUnquotedName('attachments')->setTypeName(Types::JSON)->setNotNull(false)->create());
            }

            if (!$existing->hasColumn('attachment_count')) {
                $table->addColumn(Column::editor()->setUnquotedName('attachment_count')->setTypeName(Types::INTEGER)->setDefaultValue(0)->create());
            }

            if (!$existing->hasColumn('automatic')) {
                $table->addColumn(Column::editor()->setUnquotedName('automatic')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
            }

            if (!$existing->hasColumn('text_state')) {
                $table->addColumn(Column::editor()->setUnquotedName('text_state')->setTypeName(Types::STRING)->setLength(32)->setDefaultValue('complete')->create());
            }
        })->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table) use ($schema): void {
            if ($schema->getTable('mail_intent')->hasIndex('idx_mail_message_id')) {
                return;
            }
            $table->addIndex(Index::editor()->setUnquotedName('idx_mail_message_id')->setUnquotedColumnNames('message_id')->create());
        })->create();
        $this->applySchema($schema, $target);

        // SQL: Freeze the historical range without delaying the next live read.
        $this->addSql('UPDATE contact_import_cursor SET unmatched_count = 0, failure_count = 0, history_end = last_uid');
    }

    public function down(Schema $schema): void
    {
        $target = $schema->edit()->modifyTableByUnquotedName('contact_import_cursor', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('mailbox_unavailable');
            $table->dropColumnByUnquotedName('history_uid');
            $table->dropColumnByUnquotedName('history_end');
            $table->dropColumnByUnquotedName('has_more');
            $table->dropColumnByUnquotedName('history_failed');
            $table->dropColumnByUnquotedName('pending');
            $table->dropColumnByUnquotedName('history_pending');
        })->modifyTableByUnquotedName('contact_request', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('unread_reply');
            $table->dropColumnByUnquotedName('reply_warning');
            $table->dropColumnByUnquotedName('reply_updated_at');
        })->modifyTableByUnquotedName('contact_reply', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('attachments');
            $table->dropColumnByUnquotedName('attachment_count');
            $table->dropColumnByUnquotedName('automatic');
            $table->dropColumnByUnquotedName('text_state');
        })->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
            $table->dropIndexByUnquotedName('idx_mail_message_id');
        })->create();
        $this->applySchema($schema, $target);
    }
}
