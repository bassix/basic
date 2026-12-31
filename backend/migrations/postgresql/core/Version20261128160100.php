<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

/** V4 is pre-live: fresh fixtures seed the derived index; no legacy/data upgrade is performed. */
final class Version20261128160100 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Index actual published page placements independently of working copies (#1888).';
    }
    public function up(Schema $schema): void
    {
        $table = Table::editor()->setUnquotedName('page_public_content')->setColumns(Column::editor()->setUnquotedName('page_id')->setTypeName(Types::STRING)->setLength(36)->create(), Column::editor()->setUnquotedName('locale')->setTypeName(Types::STRING)->setLength(5)->create(), Column::editor()->setUnquotedName('content_id')->setTypeName(Types::STRING)->setLength(36)->create())->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('page_id', 'locale', 'content_id')->create())->setIndexes(Index::editor()->setUnquotedName('idx_page_public_content')->setUnquotedColumnNames('content_id', 'locale', 'page_id')->create())->create();
        $this->applySchema($schema, $schema->edit()->addTable($table)->create());
    }
    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('The index protects live placements; restore a backup or repair forward.');
    }
}
