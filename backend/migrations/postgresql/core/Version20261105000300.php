<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261105000300 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Legal revisions record the live version their draft was based on and the time of their last change (SR-07, P28).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('legal_revision', static function (TableEditor $table): void {
            // The version number of the live revision when the draft was created (0: none was live); publishing refuses a draft whose base is no longer the live one.
            $table->addColumn(Column::editor()->setUnquotedName('base_version')->setTypeName(Types::INTEGER)->setDefaultValue(0)->create());
            // Null only for rows written before this column existed; the repository then reads the publish or creation time.
            $table->addColumn(Column::editor()->setUnquotedName('updated_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create());
        })->create());
        // SQL: backfill of the new column, a data change the schema editor cannot express. A draft that exists already was based on the revision that was live when it was created: the last one published before the draft (by publication time, not by revision number, because revisions could be published out of order). A tie in the second counts as published later.
        $this->addSql("UPDATE legal_revision SET base_version = COALESCE((SELECT p.version FROM legal_revision p WHERE p.kind = legal_revision.kind AND p.locale = legal_revision.locale AND p.state = 'published' AND p.published_at < legal_revision.created_at ORDER BY p.published_at DESC, p.version DESC LIMIT 1), 0) WHERE state = 'draft'");
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('legal_revision', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('base_version');
            $table->dropColumnByUnquotedName('updated_at');
        })->create());
    }
}
