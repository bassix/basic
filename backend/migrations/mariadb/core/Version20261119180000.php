<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Types\Types;

// Harmless for the previous release: the table is only exchanged in the description of the schema; the database gets two new columns that may be empty.
final class Version20261119180000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Atomic scheduled media release plans and publication failure codes (#1527).';
    }

    public function up(Schema $schema): void
    {
        $table = $this->sm->introspectTableByUnquotedName('content_language_state');
        $from = $schema->edit()->addTable($table)->create();
        $next = $table->edit()
            ->addColumn(Column::editor()->setUnquotedName('release_plan')->setTypeName(Types::TEXT)->setNotNull(false)->create())
            ->addColumn(Column::editor()->setUnquotedName('publish_failure')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create())->create();
        $this->applySchema($from, $from->edit()->dropTableByUnquotedName('content_language_state')->addTable($next)->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Release plans protect embargoes; restore a backup or repair forward.');
    }
}
