<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261028000300 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Mail intents: one row per recipient address, queued in the transaction of its record (R-31-01, R-95-51).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof MariaDBPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->addTable(
            Table::editor()
                ->setUnquotedName('mail_intent')
                ->setColumns(
                    Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
                    Column::editor()->setUnquotedName('occasion')->setTypeName(Types::STRING)->setLength(32)->create(),
                    Column::editor()->setUnquotedName('record_id')->setTypeName(Types::STRING)->setLength(36)->create(),
                    Column::editor()->setUnquotedName('role')->setTypeName(Types::STRING)->setLength(32)->create(),
                    Column::editor()->setUnquotedName('address')->setTypeName(Types::STRING)->setLength(254)->create(),
                    Column::editor()->setUnquotedName('payload')->setTypeName(Types::JSON)->setNotNull(false)->create(),
                    Column::editor()->setUnquotedName('status')->setTypeName(Types::STRING)->setLength(16)->create(),
                    Column::editor()->setUnquotedName('attempts')->setTypeName(Types::SMALLINT)->create(),
                    Column::editor()->setUnquotedName('takeovers')->setTypeName(Types::SMALLINT)->create(),
                    Column::editor()->setUnquotedName('claimed_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create(),
                    Column::editor()->setUnquotedName('claimed_by')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create(),
                    Column::editor()->setUnquotedName('accepted_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create(),
                    Column::editor()->setUnquotedName('failure_reason')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create(),
                    Column::editor()->setUnquotedName('created_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
                )
                ->setIndexes(Index::editor()->setUnquotedName('idx_mail_intent_status')->setUnquotedColumnNames('status')->create())
                ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
                ->setOptions(['charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci', 'engine' => 'InnoDB'])
                ->create(),
        )->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('mail_intent')->create());
    }
}
