<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261109143921 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Store one encrypted, administrator-managed mail account and its value-free journal.';
    }
    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof MariaDBPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->addTable(Table::editor()->setUnquotedName('mail_account')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(16)->create(),
            Column::editor()->setUnquotedName('version')->setTypeName(Types::INTEGER)->setDefaultValue(1)->create(),
            Column::editor()->setUnquotedName('label')->setTypeName(Types::STRING)->setLength(100)->create(),
            Column::editor()->setUnquotedName('from_name')->setTypeName(Types::STRING)->setLength(200)->create(),
            Column::editor()->setUnquotedName('smtp_host')->setTypeName(Types::STRING)->setLength(253)->create(),
            Column::editor()->setUnquotedName('smtp_port')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('smtp_encryption')->setTypeName(Types::STRING)->setLength(16)->create(),
            Column::editor()->setUnquotedName('smtp_username')->setTypeName(Types::STRING)->setLength(254)->create(),
            Column::editor()->setUnquotedName('smtp_password')->setTypeName(Types::TEXT)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('smtp_verified')->setTypeName(Types::BOOLEAN)->create(),
            Column::editor()->setUnquotedName('imap_host')->setTypeName(Types::STRING)->setLength(253)->create(),
            Column::editor()->setUnquotedName('imap_port')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('imap_encryption')->setTypeName(Types::STRING)->setLength(16)->create(),
            Column::editor()->setUnquotedName('imap_username')->setTypeName(Types::STRING)->setLength(254)->create(),
            Column::editor()->setUnquotedName('imap_password')->setTypeName(Types::TEXT)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('imap_verified')->setTypeName(Types::BOOLEAN)->create(),
            Column::editor()->setUnquotedName('journal')->setTypeName(Types::JSON)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->setOptions(['charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci', 'engine' => 'InnoDB'])->create())->create());
    }
    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('mail_account')->create());
    }
}
