<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\ForeignKeyConstraint;
use Doctrine\DBAL\Schema\ForeignKeyConstraint\ReferentialAction;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261219020606 extends SchemaMigration
{
    public function up(Schema $schema): void
    {
        $customer = Table::editor()->setUnquotedName('customer')->setColumns(
            $this->id('user_id'),
            $this->id('revision'),
            Column::editor()->setUnquotedName('default_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('user_id')->create())->setForeignKeyConstraints(
            $this->owner('app_user'),
            ForeignKeyConstraint::editor()->setUnquotedName('fk_customer_default_address')
                ->setUnquotedReferencingColumnNames('default_id')->setUnquotedReferencedTableName('customer_address')
                ->setUnquotedReferencedColumnNames('id')->setOnDeleteAction(ReferentialAction::SET_NULL)->create(),
        )->create();
        $address = Table::editor()->setUnquotedName('customer_address')->setColumns(
            $this->id('id'),
            $this->id('user_id'),
            Column::editor()->setUnquotedName('created_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
            Column::editor()->setUnquotedName('postal')->setTypeName(Types::JSON)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->setIndexes(Index::editor()->setUnquotedName('idx_customer_address_owner')->setUnquotedColumnNames('user_id', 'created_at', 'id')->create())
            ->setForeignKeyConstraints($this->owner('customer'))->create();
        $this->applySchema($schema, $schema->edit()->addTable($customer)->addTable($address)->create());
    }

    public function down(Schema $schema): void
    {
        $target = $schema->edit();
        $target->dropTableByUnquotedName('customer_address');
        $target->dropTableByUnquotedName('customer');
        $this->applySchema($schema, $target->create());
    }

    /** @param non-empty-string $name */
    private function id(string $name): Column
    {
        return Column::editor()->setUnquotedName($name)->setTypeName(Types::STRING)->setLength(36)->create();
    }

    /** @param non-empty-string $table */
    private function owner(string $table): ForeignKeyConstraint
    {
        return ForeignKeyConstraint::editor()
            ->setUnquotedReferencingColumnNames('user_id')->setUnquotedReferencedTableName($table)
            ->setUnquotedReferencedColumnNames('app_user' === $table ? 'id' : 'user_id')->setOnDeleteAction(ReferentialAction::CASCADE)->create();
    }
}
