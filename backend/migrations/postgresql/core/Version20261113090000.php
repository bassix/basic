<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261113090000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Attachments of contact requests (#1027): pending uploads and the files of a stored request.';
    }

    public function up(Schema $schema): void
    {
        $attachment = Table::editor()->setUnquotedName('contact_attachment')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('token_hash')->setTypeName(Types::STRING)->setLength(64)->create(),
            Column::editor()->setUnquotedName('owner_hash')->setTypeName(Types::STRING)->setLength(64)->create(),
            Column::editor()->setUnquotedName('name')->setTypeName(Types::STRING)->setLength(255)->create(),
            Column::editor()->setUnquotedName('mime')->setTypeName(Types::STRING)->setLength(64)->create(),
            Column::editor()->setUnquotedName('bytes')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('created_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
            Column::editor()->setUnquotedName('contact_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->setIndexes(
                Index::editor()->setUnquotedName('idx_contact_attachment_contact')->setUnquotedColumnNames('contact_id')->create(),
                Index::editor()->setUnquotedName('idx_contact_attachment_created')->setUnquotedColumnNames('created_at')->create(),
                Index::editor()->setUnquotedName('uniq_contact_attachment_token')->setUnquotedColumnNames('token_hash')->setType(IndexType::UNIQUE)->create(),
            )->create();
        $this->applySchema($schema, $schema->edit()->addTable($attachment)->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Contact attachments must be restored with their paired backup (database and files) or repaired forward.');
    }
}
