<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261119110000 extends SchemaMigration
{
    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->platform instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $editor = $schema->edit()->modifyTableByUnquotedName('contact_request', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('thread_order')->setTypeName(Types::INTEGER)->setDefaultValue(0)->create());
        });

        foreach (['contact_activity', 'contact_reply'] as $name) {
            $editor->modifyTableByUnquotedName($name, static function (TableEditor $table) use ($name): void {
                $table->addColumn(Column::editor()->setUnquotedName('order_key')->setTypeName(Types::INTEGER)->setDefaultValue(0)->create());
                $table->dropIndexByUnquotedName('idx_' . $name . '_parent');
                $table->addIndex(Index::editor()->setUnquotedName('idx_' . $name . '_parent')->setUnquotedColumnNames('contact_id', 'order_key')->create());

                if ('contact_activity' === $name) {
                    $table->addColumn(Column::editor()->setUnquotedName('assigned')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
                } else {
                    $table->addColumn(Column::editor()->setUnquotedName('answer')->setTypeName(Types::TEXT)->setNotNull(false)->create());
                    $table->addColumn(Column::editor()->setUnquotedName('quoted')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
                }
            });
        }
        $this->applySchema($schema, $editor->create());
        // SQL: backfill one deterministic order across both historical tables, including equal-second rows.
        $this->addSql("CREATE TEMPORARY TABLE contact_thread_backfill AS SELECT id, contact_id, source, ROW_NUMBER() OVER (ORDER BY created_at, id, source) AS order_key FROM (SELECT id, contact_id, created_at, 'activity' AS source FROM contact_activity UNION ALL SELECT id, contact_id, created_at, 'reply' AS source FROM contact_reply) entries");
        // Index the lookups of the correlated updates below; without it every updated row scans the whole table.
        $this->addSql('CREATE INDEX contact_thread_backfill_entry ON contact_thread_backfill (source, id)');
        $this->addSql('CREATE INDEX contact_thread_backfill_parent ON contact_thread_backfill (contact_id, order_key)');

        foreach (['activity', 'reply'] as $source) {
            $this->addSql("UPDATE contact_$source SET order_key = (SELECT order_key FROM contact_thread_backfill b WHERE b.id = contact_$source.id AND b.source = '$source')");
        }
        // SQL: initialize the parent counter beyond every existing child of that request.
        $this->addSql('UPDATE contact_request SET thread_order = COALESCE((SELECT MAX(order_key) FROM contact_thread_backfill b WHERE b.contact_id = contact_request.id), 0)');
        // SQL: remember the assignment fact independently of the erasable staff identifier.
        $this->addSql("UPDATE contact_activity SET assigned = TRUE WHERE kind = 'assignment' AND message IS NOT NULL");
        $this->addSql('DROP TABLE contact_thread_backfill');
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Thread order and assignment facts must be preserved; restore a backup.');
    }
}
