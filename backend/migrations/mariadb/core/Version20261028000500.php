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

final class Version20261028000500 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Contact requests: one row per accepted or quarantined submission, the client only as a hash (R-31-03, R-95-17).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof MariaDBPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->addTable(
            Table::editor()
                ->setUnquotedName('contact_request')
                ->setColumns(
                    Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
                    Column::editor()->setUnquotedName('name')->setTypeName(Types::STRING)->setLength(100)->create(),
                    Column::editor()->setUnquotedName('email')->setTypeName(Types::STRING)->setLength(254)->create(),
                    Column::editor()->setUnquotedName('subject')->setTypeName(Types::STRING)->setLength(150)->setNotNull(false)->create(),
                    Column::editor()->setUnquotedName('message')->setTypeName(Types::TEXT)->create(),
                    Column::editor()->setUnquotedName('locale')->setTypeName(Types::STRING)->setLength(5)->create(),
                    Column::editor()->setUnquotedName('status')->setTypeName(Types::STRING)->setLength(8)->create(),
                    Column::editor()->setUnquotedName('ip_hash')->setTypeName(Types::STRING)->setLength(64)->create(),
                    Column::editor()->setUnquotedName('content_hash')->setTypeName(Types::STRING)->setLength(64)->create(),
                    Column::editor()->setUnquotedName('extra')->setTypeName(Types::JSON)->create(),
                    Column::editor()->setUnquotedName('created_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
                )
                ->setIndexes(
                    Index::editor()->setUnquotedName('idx_contact_request_status')->setUnquotedColumnNames('status', 'created_at')->create(),
                    Index::editor()->setUnquotedName('idx_contact_request_duplicate')->setUnquotedColumnNames('ip_hash', 'content_hash', 'created_at')->create(),
                )
                ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
                ->setOptions(['charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci', 'engine' => 'InnoDB'])
                ->create(),
        )->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('contact_request')->create());
    }
}
