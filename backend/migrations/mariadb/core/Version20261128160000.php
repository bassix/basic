<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Types\Types;

// Harmless for the previous release: the table is only exchanged in the description of the schema; the database gets two new columns that may be empty.
final class Version20261128160000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'V4 page scheduled release plans and failure codes (#1888).';
    }
    public function up(Schema $schema): void
    {
        $table = $this->sm->introspectTableByUnquotedName('page_language_state');
        $from = new Schema()->edit()->addTable($table)->create();
        $next = $table->edit()->addColumn(Column::editor()->setUnquotedName('release_plan')->setTypeName(Types::TEXT)->setNotNull(false)->create())->addColumn(Column::editor()->setUnquotedName('publish_failure')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create())->create();
        $this->applySchema($from, $from->edit()->dropTableByUnquotedName('page_language_state')->addTable($next)->create());
        $index = Index::editor()->setUnquotedName('idx_page_path_entry')->setUnquotedColumnNames('entry_id', 'locale', 'current')->create();
        // SQL: index-only platform DDL preserves page_path's ownership CHECK, which DBAL cannot model during a SQLite table rebuild.
        $this->addSql($this->platform->getCreateIndexSQL($index, 'page_path'));

    }
    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Release plans protect embargoes; restore a backup or repair forward.');
    }
}
