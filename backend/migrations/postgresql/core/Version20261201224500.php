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

final class Version20261201224500 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Keep private reset-mail erasure evidence after reset credentials are removed.';
    }

    public function up(Schema $schema): void
    {
        $table = Table::editor()->setUnquotedName('reset_mail_record')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('user_id')->setTypeName(Types::STRING)->setLength(36)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->setIndexes(Index::editor()->setUnquotedName('idx_reset_mail_user')->setUnquotedColumnNames('user_id')->create())
            ->create();
        $this->applySchema($schema, $schema->edit()->addTable($table)->create());
        // SQL: only a surviving reset credential proves ownership; never infer it from a recipient address.
        $this->addSql('INSERT INTO reset_mail_record (id, user_id) SELECT id, user_id FROM password_reset_request');
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Private reset-mail erasure evidence must survive credential removal.');
    }
}
