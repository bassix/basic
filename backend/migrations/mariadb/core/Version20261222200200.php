<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\ForeignKeyConstraint;
use Doctrine\DBAL\Schema\ForeignKeyConstraint\ReferentialAction;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261222200200 extends SchemaMigration
{
    public function up(Schema $schema): void
    {
        // schema_filter excludes these DBAL tables. Compare only the tables owned by this version.
        $this->applySchema(new Schema(), $this->people());
    }

    public function down(Schema $schema): void
    {
        foreach (['customer_account', 'customer_address', 'customer'] as $table) {
            $this->abortIf(false !== $this->connection->fetchOne('SELECT 1 FROM ' . $table . ' LIMIT 1'), 'Cannot drop populated ' . $table);
        }
        $this->applySchema($this->people(), new Schema());
    }

    private function people(): Schema
    {
        $customer = Table::editor()->setUnquotedName('customer')->setColumns(
            $this->text('id', 36),
            Column::editor()->setUnquotedName('email')->setTypeName(Types::STRING)->setLength(254)
                ->setCharset('utf8mb4')->setCollation('utf8mb4_bin')->create(),
            $this->text('first_name', 100, true),
            $this->text('last_name', 100, true),
            $this->text('phone', 30, true),
            $this->text('locale', 5),
            $this->text('profile_source', 8),
            $this->time('shared_at', true),
            $this->time('verified_at', true),
            $this->time('trashed_at', true),
            $this->text('status', 11),
            $this->text('default_billing_address_id', 36, true),
            $this->text('default_shipping_address_id', 36, true),
            Column::editor()->setUnquotedName('revision')->setTypeName(Types::INTEGER)->setDefaultValue(1)->create(),
            $this->time('created_at'),
            $this->time('updated_at'),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->setIndexes(
            Index::editor()->setUnquotedName('uniq_customer_email')->setUnquotedColumnNames('email')->setType(IndexType::UNIQUE)->create(),
            Index::editor()->setUnquotedName('idx_cust_state_created')->setUnquotedColumnNames('status', 'created_at', 'id')->create(),
            Index::editor()->setUnquotedName('idx_cust_name')->setUnquotedColumnNames('last_name', 'first_name', 'id')->create(),
            Index::editor()->setUnquotedName('idx_cust_billing')->setUnquotedColumnNames('default_billing_address_id')->create(),
            Index::editor()->setUnquotedName('idx_cust_shipping')->setUnquotedColumnNames('default_shipping_address_id')->create(),
        )->setForeignKeyConstraints(
            ForeignKeyConstraint::editor()->setUnquotedName('fk_cust_default_billing')
                ->setUnquotedReferencingColumnNames('default_billing_address_id')->setUnquotedReferencedTableName('customer_address')
                ->setUnquotedReferencedColumnNames('id')->setOnDeleteAction(ReferentialAction::SET_NULL)->create(),
            ForeignKeyConstraint::editor()->setUnquotedName('fk_cust_default_shipping')
                ->setUnquotedReferencingColumnNames('default_shipping_address_id')->setUnquotedReferencedTableName('customer_address')
                ->setUnquotedReferencedColumnNames('id')->setOnDeleteAction(ReferentialAction::SET_NULL)->create(),
        )->create();
        $address = Table::editor()->setUnquotedName('customer_address')->setColumns(
            $this->text('id', 36),
            $this->text('customer_id', 36),
            $this->text('source', 8),
            $this->time('shared_at', true),
            $this->time('created_at'),
            $this->time('updated_at'),
            Column::editor()->setUnquotedName('postal')->setTypeName(Types::JSON)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->setIndexes(
            Index::editor()->setUnquotedName('idx_cust_addr_customer')->setUnquotedColumnNames('customer_id', 'created_at', 'id')->create(),
        )->setForeignKeyConstraints(
            ForeignKeyConstraint::editor()->setUnquotedName('fk_cust_addr_customer')
                ->setUnquotedReferencingColumnNames('customer_id')->setUnquotedReferencedTableName('customer')
                ->setUnquotedReferencedColumnNames('id')->setOnDeleteAction(ReferentialAction::CASCADE)->create(),
        )->create();
        $account = Table::editor()->setUnquotedName('customer_account')->setColumns(
            $this->text('id', 36),
            $this->text('customer_id', 36),
            $this->text('password_hash', 255, true),
            $this->text('status', 11),
            $this->text('deactivated_from', 11, true),
            Column::editor()->setUnquotedName('security_version')->setTypeName(Types::INTEGER)->setDefaultValue(1)->create(),
            Column::editor()->setUnquotedName('version')->setTypeName(Types::INTEGER)->setDefaultValue(1)->create(),
            $this->time('invited_at', true),
            $this->time('confirmed_at', true),
            $this->time('last_login_at', true),
            $this->time('created_at'),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->setIndexes(
            Index::editor()->setUnquotedName('uniq_cust_account_customer')->setUnquotedColumnNames('customer_id')->setType(IndexType::UNIQUE)->create(),
        )->setForeignKeyConstraints(
            ForeignKeyConstraint::editor()->setUnquotedName('fk_cust_account_customer')
                ->setUnquotedReferencingColumnNames('customer_id')->setUnquotedReferencedTableName('customer')
                ->setUnquotedReferencedColumnNames('id')->setOnDeleteAction(ReferentialAction::CASCADE)->create(),
        )->create();

        return new Schema([$customer, $address, $account]);
    }

    /** @param non-empty-string $name */
    private function text(string $name, int $length, bool $nullable = false): Column
    {
        return Column::editor()->setUnquotedName($name)->setTypeName(Types::STRING)->setLength($length)->setNotNull(!$nullable)->create();
    }

    /** @param non-empty-string $name */
    private function time(string $name, bool $nullable = false): Column
    {
        return Column::editor()->setUnquotedName($name)->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(!$nullable)->create();
    }
}
