<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261110104500 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Durable cross-root Page route revision; no content or URL transformation (#914).';
    }
    public function up(Schema $schema): void
    {
        $table = Table::editor()->setUnquotedName('managed_page_catalog')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('revision')->setTypeName(Types::INTEGER)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->create();
        $this->applySchema($schema, $schema->edit()->addTable($table)->create());
        // SQL: initialize the singleton concurrency token; no existing content is inspected or changed.
        $this->addSql('INSERT INTO managed_page_catalog (id, revision) VALUES (1, 0)');
    }
    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('managed_page_catalog')->create());
    }
}
