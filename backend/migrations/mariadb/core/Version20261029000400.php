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

final class Version20261029000400 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Password reset links of active staff accounts: token hash only, expiry, security version, used (R-32-11, R-95-34).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof MariaDBPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->addTable(
            Table::editor()
                ->setUnquotedName('password_reset_request')
                ->setColumns(
                    Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
                    Column::editor()->setUnquotedName('user_id')->setTypeName(Types::STRING)->setLength(36)->create(),
                    Column::editor()->setUnquotedName('token_hash')->setTypeName(Types::STRING)->setLength(64)->create(),
                    Column::editor()->setUnquotedName('expires_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
                    Column::editor()->setUnquotedName('security_version')->setTypeName(Types::INTEGER)->create(),
                    Column::editor()->setUnquotedName('created_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
                    Column::editor()->setUnquotedName('used_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create(),
                )
                ->setIndexes(
                    Index::editor()->setUnquotedName('uniq_password_reset_token')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('token_hash')->create(),
                    Index::editor()->setUnquotedName('idx_password_reset_user')->setUnquotedColumnNames('user_id', 'created_at')->create(),
                )
                ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
                ->setOptions(['charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci', 'engine' => 'InnoDB'])
                ->create(),
        )->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('password_reset_request')->create());
    }
}
