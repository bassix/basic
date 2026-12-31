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

final class Version20261028000100 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Drop the single-use store of form token nonces: the contact reveal is removed and replay is not a goal of the token (R-95-11).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof MariaDBPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('used_form_tokens')->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->addTable(
            Table::editor()
                ->setUnquotedName('used_form_tokens')
                ->setColumns(
                    Column::editor()->setUnquotedName('nonce')->setTypeName(Types::STRING)->setLength(32)->create(),
                    Column::editor()->setUnquotedName('expires_at')->setTypeName(Types::BIGINT)->create(),
                )
                ->setIndexes(Index::editor()->setUnquotedName('idx_used_token_expires')->setUnquotedColumnNames('expires_at')->create())
                ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('nonce')->create())
                ->setOptions(['charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci', 'engine' => 'InnoDB'])
                ->create(),
        )->create());
    }
}
