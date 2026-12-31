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

final class Version20261029000100 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Staff accounts: normalized unique e-mail, Argon2id hash, profiles, status and security version (R-32-10, R-32-30).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof MariaDBPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->addTable(
            Table::editor()
                ->setUnquotedName('app_user')
                ->setColumns(
                    Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
                    // Binary collation on MariaDB only: *_ci would fold case and accents, so `jose` and `josé` would collide.
                    Column::editor()->setUnquotedName('email')->setTypeName(Types::STRING)->setLength(254)->setCharset('utf8mb4')->setCollation('utf8mb4_bin')->create(),
                    Column::editor()->setUnquotedName('display_name')->setTypeName(Types::STRING)->setLength(100)->setNotNull(false)->create(),
                    Column::editor()->setUnquotedName('password_hash')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create(),
                    Column::editor()->setUnquotedName('profiles')->setTypeName(Types::JSON)->create(),
                    Column::editor()->setUnquotedName('status')->setTypeName(Types::STRING)->setLength(11)->create(),
                    Column::editor()->setUnquotedName('locale')->setTypeName(Types::STRING)->setLength(5)->create(),
                    Column::editor()->setUnquotedName('security_version')->setTypeName(Types::INTEGER)->create(),
                    Column::editor()->setUnquotedName('created_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
                )
                ->setIndexes(Index::editor()->setUnquotedName('uniq_app_user_email')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('email')->create())
                ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
                ->setOptions(['charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci', 'engine' => 'InnoDB'])
                ->create(),
        )->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('app_user')->create());
    }
}
