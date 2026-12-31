<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261106000600 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Database-scoped demo import receipt; operator deletions remain deleted (#690).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $target = $schema->edit();
        $target->addTable(Table::editor()->setUnquotedName('fixture_load')
            ->setColumns(Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(64)->create())
            ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->create());
        $this->applySchema($schema, $target->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('fixture_load')->create());
    }
}
