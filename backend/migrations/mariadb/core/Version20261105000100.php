<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261105000100 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Legal documents with revisions: imprint, privacy and terms per locale, one live revision each (SR-07, P27).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof MariaDBPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->addTable(
            Table::editor()
                ->setUnquotedName('legal_revision')
                ->setColumns(
                    Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
                    Column::editor()->setUnquotedName('kind')->setTypeName(Types::STRING)->setLength(16)->create(),
                    Column::editor()->setUnquotedName('locale')->setTypeName(Types::STRING)->setLength(5)->create(),
                    Column::editor()->setUnquotedName('version')->setTypeName(Types::INTEGER)->create(),
                    Column::editor()->setUnquotedName('state')->setTypeName(Types::STRING)->setLength(9)->create(),
                    // Null for every revision but the live one: unique indexes accept many nulls on all three engines.
                    Column::editor()->setUnquotedName('live')->setTypeName(Types::SMALLINT)->setNotNull(false)->create(),
                    Column::editor()->setUnquotedName('title')->setTypeName(Types::STRING)->setLength(200)->create(),
                    Column::editor()->setUnquotedName('body')->setTypeName(Types::TEXT)->setLength(262144)->create(),
                    Column::editor()->setUnquotedName('author_id')->setTypeName(Types::STRING)->setLength(36)->create(),
                    // Optimistic lock: publishing bumps it, so a writer that still holds the draft cannot overwrite the published content.
                    Column::editor()->setUnquotedName('lock_version')->setTypeName(Types::INTEGER)->setDefaultValue(1)->create(),
                    Column::editor()->setUnquotedName('created_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
                    Column::editor()->setUnquotedName('published_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create(),
                )
                ->setIndexes(
                    Index::editor()->setUnquotedName('uniq_legal_revision_version')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('kind', 'locale', 'version')->create(),
                    Index::editor()->setUnquotedName('uniq_legal_revision_live')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('kind', 'locale', 'live')->create(),
                )
                ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
                ->setOptions(['charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci', 'engine' => 'InnoDB'])
                ->create(),
        )->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('legal_revision')->create());
    }
}
