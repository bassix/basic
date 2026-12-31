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

// Harmless for the previous release: both unique indexes cover new columns only, which stay empty for what the previous release writes.
final class Version20261110210000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Correlated inbound contact replies, bounded IMAP cursor and deletion tombstones.';
    }

    public function up(Schema $schema): void
    {
        $cursor = Table::editor()->setUnquotedName('contact_import_cursor')->setColumns(
            Column::editor()->setUnquotedName('source_key')->setTypeName(Types::STRING)->setLength(64)->create(),
            Column::editor()->setUnquotedName('active')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create(),
            Column::editor()->setUnquotedName('uid_validity')->setTypeName(Types::BIGINT)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('last_uid')->setTypeName(Types::BIGINT)->setDefaultValue(0)->create(),
            Column::editor()->setUnquotedName('imported_count')->setTypeName(Types::INTEGER)->setDefaultValue(0)->create(),
            Column::editor()->setUnquotedName('unmatched_count')->setTypeName(Types::INTEGER)->setDefaultValue(0)->create(),
            Column::editor()->setUnquotedName('failure_count')->setTypeName(Types::INTEGER)->setDefaultValue(0)->create(),
            Column::editor()->setUnquotedName('updated_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('source_key')->create())->create();
        $deletion = Table::editor()->setUnquotedName('contact_deletion')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('deleted_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->create();
        $target = $schema->edit()->modifyTableByUnquotedName('contact_reply', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('direction')->setTypeName(Types::STRING)->setLength(8)->setDefaultValue('outgoing')->create());
            $table->addColumn(Column::editor()->setUnquotedName('reported_from')->setTypeName(Types::STRING)->setLength(254)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('source_key')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('uid_validity')->setTypeName(Types::BIGINT)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('imap_uid')->setTypeName(Types::BIGINT)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('message_id_hash')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('attachment_present')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
            $table->addIndex(Index::editor()->setUnquotedName('uniq_contact_inbound_uid')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('source_key', 'uid_validity', 'imap_uid')->create());
            $table->addIndex(Index::editor()->setUnquotedName('uniq_contact_inbound_message')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('source_key', 'message_id_hash')->create());
        })->addTable($cursor)->addTable($deletion)->create();
        $this->applySchema($schema, $target);
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Imported messages and deletion tombstones must be restored with their paired backup or repaired forward.');
    }
}
