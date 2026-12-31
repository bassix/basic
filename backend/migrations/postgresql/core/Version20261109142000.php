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

final class Version20261109142000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Persist contact reply content and its parent linkage (#593).';
    }
    public function up(Schema $schema): void
    {
        $table = Table::editor()->setUnquotedName('contact_reply')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('contact_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('subject')->setTypeName(Types::STRING)->setLength(200)->create(),
            Column::editor()->setUnquotedName('message')->setTypeName(Types::TEXT)->create(),
            Column::editor()->setUnquotedName('created_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->setIndexes(Index::editor()->setUnquotedName('idx_contact_reply_parent')->setUnquotedColumnNames('contact_id', 'created_at')->create())->create();
        $this->applySchema($schema, $schema->edit()->addTable($table)->create());
    }
    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Reply content must be restored with its paired backup or repaired forward.');
    }
}
