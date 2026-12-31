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

final class Version20261225160000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Self-registrations of customers until their mailbox is proven (plan 31, 4.1 and 8.1; #2512).';
    }

    public function up(Schema $schema): void
    {
        // schema_filter excludes this DBAL table. Compare only what this version owns.
        $this->applySchema(new Schema(), $this->registrations());
    }

    public function down(Schema $schema): void
    {
        $this->abortIf(false !== $this->connection->fetchOne('SELECT 1 FROM customer_registration LIMIT 1'), 'Cannot drop populated customer_registration');
        $this->applySchema($this->registrations(), new Schema());
    }

    private function registrations(): Schema
    {
        return new Schema([Table::editor()->setUnquotedName('customer_registration')->setColumns(
            $this->text('id', 36),
            $this->address('email', false),
            $this->address('pending_email', true),
            $this->text('first_name', 100, true),
            $this->text('last_name', 100, true),
            $this->text('locale', 5),
            $this->text('status', 11),
            Column::editor()->setUnquotedName('generation')->setTypeName(Types::INTEGER)->setDefaultValue(1)->create(),
            $this->text('token_hash', 64, true),
            $this->time('expires_at', true),
            $this->time('pending_since'),
            $this->time('created_at'),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->setIndexes(
            Index::editor()->setUnquotedName('uniq_cust_reg_pending')->setUnquotedColumnNames('pending_email')->setType(IndexType::UNIQUE)->create(),
            Index::editor()->setUnquotedName('uniq_cust_reg_token')->setUnquotedColumnNames('token_hash')->setType(IndexType::UNIQUE)->create(),
            Index::editor()->setUnquotedName('idx_cust_reg_email')->setUnquotedColumnNames('email', 'pending_since', 'id')->create(),
            Index::editor()->setUnquotedName('idx_cust_reg_state')->setUnquotedColumnNames('status', 'pending_since', 'id')->create(),
        )->create()]);
    }

    /** @param non-empty-string $name */
    private function address(string $name, bool $nullable): Column
    {
        return Column::editor()->setUnquotedName($name)->setTypeName(Types::STRING)->setLength(254)->setNotNull(!$nullable)
            ->setCharset('utf8mb4')->setCollation('utf8mb4_bin')->create();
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
