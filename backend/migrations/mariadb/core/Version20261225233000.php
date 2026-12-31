<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\ForeignKeyConstraint;
use Doctrine\DBAL\Schema\ForeignKeyConstraint\ReferentialAction;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Uid\Uuid;

// Harmless for the previous release: v3.9 has no customer area; only its commands for the move of the records read these tables, no request and no worker.
/**
 * The row that #2506 called `customer` was one person. It becomes a row of `customer_person` and keeps its id, because the
 * erasure ledger, the comments of the customer area (`post_comment.account_id`) and the owners of mails
 * (`mail_intent.account_owner_id`, and `reset_mail_record.user_id` with the entry `person`) name that id and mean the person:
 * none of them is touched. With the entry `account` that column names a sign-in, with `signup` a registration and with `admin`
 * a staff account, and those ids stay as they are too.
 * The customer who buys gets an id of its own (plan 31, R-31-118, R-31-140).
 */
final class Version20261225233000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'A customer is a person or a company, with persons and contact details of its own (plan 31, 4.1 and 25.8; #2860).';
    }

    public function up(Schema $schema): void
    {
        // Read before a statement is queued: the table still has its former shape.
        $rows = $this->connection->fetchAllAssociative('SELECT id, phone FROM customer ORDER BY id');
        // schema_filter excludes these DBAL tables. Compare only what this version owns.
        $this->applySchema(new Schema(), new Schema([$this->person(false), $this->contact(false)]));
        // SQL: the persons take over their rows; until the customers have their new ids both ids are the same.
        $this->addSql('INSERT INTO customer_person (id, customer_id, email, first_name, last_name, locale, profile_source, shared_at, verified_at, created_at, updated_at)'
            . ' SELECT id, id, email, first_name, last_name, locale, profile_source, shared_at, verified_at, created_at, updated_at FROM customer');

        foreach ($rows as $row) {
            if (null !== $row['phone']) {
                // SQL: no telephone number passes through PHP or a log of the migration.
                $this->addSql('INSERT INTO customer_contact (id, customer_id, person_id, kind, value, source, shared_at, created_at, updated_at)'
                    . " SELECT ?, id, id, 'phone', phone, profile_source, shared_at, created_at, updated_at FROM customer WHERE id = ?", [Uuid::v7()->toRfc4122(), $row['id']], [ParameterType::STRING, ParameterType::STRING]);
            }
        }
        $this->applySchema(new Schema([$this->account('customer')]), new Schema([$this->account(null)]));
        // SQL: the column keeps its values and gets the name of what they are.
        $this->addSql('ALTER TABLE customer_account RENAME COLUMN customer_id TO person_id');
        $this->applySchema(new Schema([$this->formerCustomer(), $this->address(true)]), new Schema([$this->customer(false), $this->address(false)]));
        // SQL: every customer of before is a private one with one person. Its sharing spoke of the name, which is the person's now.
        $this->addSql("UPDATE customer SET kind = 'person', source = profile_source, main_person_id = id, shared_at = NULL");

        foreach ($rows as $row) {
            $id = Uuid::v7()->toRfc4122();

            foreach (['customer' => 'id', 'customer_address' => 'customer_id', 'customer_person' => 'customer_id', 'customer_contact' => 'customer_id'] as $table => $column) {
                // SQL: the new id of the customer, in each table that means the customer.
                $this->addSql('UPDATE ' . $table . ' SET ' . $column . ' = ? WHERE ' . $column . ' = ?', [$id, $row['id']], [ParameterType::STRING, ParameterType::STRING]);
            }
        }
        $this->applySchema(
            new Schema([$this->customer(false), $this->address(false), $this->person(false), $this->contact(false), $this->account(null, 'person_id')]),
            new Schema([$this->customer(true), $this->address(true), $this->person(true), $this->contact(true), $this->account('customer_person', 'person_id')]),
        );
        // SQL: a session of before does not name the person.
        $this->addSql('DELETE FROM customer_session');
    }

    public function down(Schema $schema): void
    {
        foreach (['customer_account', 'customer_contact', 'customer_person', 'customer_address', 'customer'] as $table) {
            $this->abortIf(false !== $this->connection->fetchOne('SELECT 1 FROM ' . $table . ' LIMIT 1'), 'Cannot give the former tables back: populated ' . $table);
        }
        $this->applySchema(new Schema([$this->customer(true), $this->address(true), $this->person(true), $this->contact(true), $this->account('customer_person', 'person_id')]), new Schema());
        $this->applySchema(new Schema(), new Schema([$this->formerCustomer(), $this->address(true), $this->account('customer')]));
    }

    /** The table of #2506. */
    private function formerCustomer(): Table
    {
        return Table::editor()->setUnquotedName('customer')->setColumns(...$this->formerColumns())
            ->setPrimaryKeyConstraint($this->primary())->setIndexes(
                Index::editor()->setUnquotedName('uniq_customer_email')->setUnquotedColumnNames('email')->setType(IndexType::UNIQUE)->create(),
                $this->index('idx_cust_state_created', 'status', 'created_at', 'id'),
                $this->index('idx_cust_name', 'last_name', 'first_name', 'id'),
                $this->index('idx_cust_billing', 'default_billing_address_id'),
                $this->index('idx_cust_shipping', 'default_shipping_address_id'),
            )->setForeignKeyConstraints(...$this->defaults())->create();
    }

    /** @return non-empty-list<Column> */
    private function formerColumns(): array
    {
        return [
            $this->text('id', 36),
            $this->email('email', false),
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
            $this->counter('revision'),
            $this->time('created_at'),
            $this->time('updated_at'),
        ];
    }

    /** The one who buys; `$whole` is the table of plan 31, 4.1, otherwise both shapes at once while the rows move. */
    private function customer(bool $whole): Table
    {
        if (!$whole) {
            return Table::editor()->setUnquotedName('customer')->setColumns(
                ...$this->formerColumns(),
                ...[$this->text('kind', 8, true), $this->text('company_name', 100, true), $this->text('vat_id', 20, true), $this->text('source', 8, true), $this->text('main_person_id', 36, true)],
            )->setPrimaryKeyConstraint($this->primary())->setIndexes(
                $this->index('idx_cust_state_created', 'status', 'created_at', 'id'),
                $this->index('idx_cust_billing', 'default_billing_address_id'),
                $this->index('idx_cust_shipping', 'default_shipping_address_id'),
            )->setForeignKeyConstraints(...$this->defaults())->create();
        }

        return Table::editor()->setUnquotedName('customer')->setColumns(
            $this->text('id', 36),
            $this->text('kind', 8),
            $this->text('company_name', 100, true),
            $this->text('vat_id', 20, true),
            $this->text('source', 8),
            $this->time('shared_at', true),
            $this->text('main_person_id', 36, true),
            $this->time('trashed_at', true),
            $this->text('status', 11),
            $this->text('default_billing_address_id', 36, true),
            $this->text('default_shipping_address_id', 36, true),
            $this->counter('revision'),
            $this->time('created_at'),
            $this->time('updated_at'),
        )->setPrimaryKeyConstraint($this->primary())->setIndexes(
            $this->index('idx_cust_state_created', 'status', 'created_at', 'id'),
            $this->index('idx_cust_billing', 'default_billing_address_id'),
            $this->index('idx_cust_shipping', 'default_shipping_address_id'),
            $this->index('idx_cust_main_person', 'main_person_id'),
        )->setForeignKeyConstraints(...[...$this->defaults(), $this->key('fk_cust_main_person', 'main_person_id', 'customer_person', ReferentialAction::SET_NULL)])->create();
    }

    /** Somebody of a customer: the row of #2506 with its id. */
    private function person(bool $keyed): Table
    {
        return Table::editor()->setUnquotedName('customer_person')->setColumns(
            $this->text('id', 36),
            $this->text('customer_id', 36),
            $this->email('email', true),
            $this->text('first_name', 100, true),
            $this->text('last_name', 100, true),
            $this->text('locale', 5),
            $this->text('profile_source', 8),
            $this->time('shared_at', true),
            $this->time('verified_at', true),
            $this->time('held_since', true),
            $this->time('created_at'),
            $this->time('updated_at'),
        )->setPrimaryKeyConstraint($this->primary())->setIndexes(
            Index::editor()->setUnquotedName('uniq_cust_person_email')->setUnquotedColumnNames('email')->setType(IndexType::UNIQUE)->create(),
            $this->index('idx_cust_person_customer', 'customer_id', 'created_at', 'id'),
        )->setForeignKeyConstraints(...($keyed ? [$this->key('fk_cust_person_customer', 'customer_id', 'customer', ReferentialAction::CASCADE)] : []))->create();
    }

    private function contact(bool $keyed): Table
    {
        return Table::editor()->setUnquotedName('customer_contact')->setColumns(
            $this->text('id', 36),
            $this->text('customer_id', 36),
            $this->text('person_id', 36, true),
            $this->text('kind', 8),
            $this->email('value', false),
            $this->text('label', 60, true),
            $this->text('source', 8),
            $this->time('shared_at', true),
            $this->time('created_at'),
            $this->time('updated_at'),
        )->setPrimaryKeyConstraint($this->primary())->setIndexes(
            $this->index('idx_cust_contact_customer', 'customer_id', 'created_at', 'id'),
            $this->index('idx_cust_contact_person', 'person_id'),
            $this->index('idx_cust_contact_value', 'kind', 'value'),
        )->setForeignKeyConstraints(...($keyed ? [
            $this->key('fk_cust_contact_customer', 'customer_id', 'customer', ReferentialAction::CASCADE),
            $this->key('fk_cust_contact_person', 'person_id', 'customer_person', ReferentialAction::CASCADE),
        ] : []))->create();
    }

    private function address(bool $keyed): Table
    {
        return Table::editor()->setUnquotedName('customer_address')->setColumns(
            $this->text('id', 36),
            $this->text('customer_id', 36),
            $this->text('source', 8),
            $this->time('shared_at', true),
            $this->time('created_at'),
            $this->time('updated_at'),
            Column::editor()->setUnquotedName('postal')->setTypeName(Types::JSON)->create(),
        )->setPrimaryKeyConstraint($this->primary())->setIndexes(
            $this->index('idx_cust_addr_customer', 'customer_id', 'created_at', 'id'),
        )->setForeignKeyConstraints(...($keyed ? [$this->key('fk_cust_addr_customer', 'customer_id', 'customer', ReferentialAction::CASCADE)] : []))->create();
    }

    /**
     * The sign-in, of a customer before and of a person after; without `$of` it has neither the unique index nor the key.
     *
     * @param 'customer'|'customer_person'|null $of
     * @param 'customer_id'|'person_id'         $column
     */
    private function account(?string $of, string $column = 'customer_id'): Table
    {
        $table = Table::editor()->setUnquotedName('customer_account')->setColumns(
            $this->text('id', 36),
            $this->text($column, 36),
            $this->text('password_hash', 255, true),
            $this->text('status', 11),
            $this->text('deactivated_from', 11, true),
            $this->counter('security_version'),
            $this->counter('version'),
            $this->time('invited_at', true),
            $this->time('confirmed_at', true),
            $this->time('last_login_at', true),
            $this->time('created_at'),
        )->setPrimaryKeyConstraint($this->primary());

        if (null !== $of) {
            $name = 'person_id' === $column ? 'person' : 'customer';
            $table = $table->setIndexes(Index::editor()->setUnquotedName('uniq_cust_account_' . $name)->setUnquotedColumnNames($column)->setType(IndexType::UNIQUE)->create())
                ->setForeignKeyConstraints($this->key('fk_cust_account_' . $name, $column, $of, ReferentialAction::CASCADE));
        }

        return $table->create();
    }

    /** @return list<ForeignKeyConstraint> */
    private function defaults(): array
    {
        return [
            $this->key('fk_cust_default_billing', 'default_billing_address_id', 'customer_address', ReferentialAction::SET_NULL),
            $this->key('fk_cust_default_shipping', 'default_shipping_address_id', 'customer_address', ReferentialAction::SET_NULL),
        ];
    }

    /**
     * @param non-empty-string $name
     * @param non-empty-string $column
     * @param non-empty-string $table
     */
    private function key(string $name, string $column, string $table, ReferentialAction $deleted): ForeignKeyConstraint
    {
        return ForeignKeyConstraint::editor()->setUnquotedName($name)->setUnquotedReferencingColumnNames($column)
            ->setUnquotedReferencedTableName($table)->setUnquotedReferencedColumnNames('id')->setOnDeleteAction($deleted)->create();
    }

    /**
     * @param non-empty-string $name
     * @param non-empty-string ...$columns
     */
    private function index(string $name, string ...$columns): Index
    {
        return Index::editor()->setUnquotedName($name)->setUnquotedColumnNames(...$columns)->create();
    }

    private function primary(): PrimaryKeyConstraint
    {
        return PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create();
    }

    /** @param non-empty-string $name */
    private function email(string $name, bool $nullable): Column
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
    private function counter(string $name): Column
    {
        return Column::editor()->setUnquotedName($name)->setTypeName(Types::INTEGER)->setDefaultValue(1)->create();
    }

    /** @param non-empty-string $name */
    private function time(string $name, bool $nullable = false): Column
    {
        return Column::editor()->setUnquotedName($name)->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(!$nullable)->create();
    }
}
