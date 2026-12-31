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

final class Version20261110220000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Durable metadata-only mail content erasure jobs.';
    }

    public function up(Schema $schema): void
    {
        $table = Table::editor()->setUnquotedName('mail_content_erasure')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('relative_path')->setTypeName(Types::STRING)->setLength(255)->create(),
            Column::editor()->setUnquotedName('queued_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->setIndexes(Index::editor()->setUnquotedName('idx_mail_content_erasure_queued')->setUnquotedColumnNames('queued_at', 'id')->create())
            ->create();
        $this->applySchema($schema, $schema->edit()->addTable($table)->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Pending mail content erasure jobs must be drained before schema rollback.');
    }
}
