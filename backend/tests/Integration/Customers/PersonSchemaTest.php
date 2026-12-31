<?php

declare(strict_types=1);

namespace App\Tests\Integration\Customers;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\ForeignKeyConstraint\ReferentialAction;
use Doctrine\DBAL\Schema\Index\IndexedColumn;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Exception\AbortMigration;
use Doctrine\Migrations\Version\Version;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class PersonSchemaTest extends KernelTestCase
{
    public function testNumberUpgradeWithExistingOwnersAndRollback(): void
    {
        self::bootKernel();

        $db = self::getContainer()->get(Connection::class);
        self::assertStringContainsString('Version20261226160000 #', (string) file_get_contents(__DIR__ . '/../../../migrations/needs-maintenance.txt'));
        $counter = 'SELECT last_value FROM customer_number_counter WHERE singleton = 1';
        $number = "SELECT issued FROM customer_number WHERE origin = 'record' AND owner_id = 'rollback'";
        $before = $db->fetchOne($counter);
        $db->beginTransaction();

        try {
            $db->insert('customer', [
                'id'         => 'rollback', 'kind' => 'person', 'source' => 'staff', 'status' => 'active',
                'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00',
            ]);
            self::assertIsString($db->fetchOne($number));
            $db->insert('customer', [
                'id'         => 'retired', 'kind' => 'person', 'source' => 'staff', 'status' => 'active',
                'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00',
            ]);
            $issued = $db->fetchOne("SELECT issued FROM customer_number WHERE origin = 'record' AND owner_id = 'retired'");
            self::assertIsString($issued);
            $db->delete('customer', ['id' => 'retired']);
            $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
            self::assertInstanceOf(DependencyFactory::class, $factory);
            $class = $factory->getMigrationRepository()->getMigration(new Version(\DoctrineMigrations\Core\Version20261226160000::class))->getMigration()::class;
            $down = new $class($db, new NullLogger());

            try {
                $down->down($db->createSchemaManager()->introspectSchema());
                self::fail('A retired number was released.');
            } catch (AbortMigration $failure) {
                self::assertStringContainsString('stay reserved', $failure->getMessage());
                self::assertSame([], $down->getSql());
                self::assertNull($db->fetchOne('SELECT owner_id FROM customer_number WHERE issued = ?', [$issued]));
                self::assertIsString($db->fetchOne($number));
            }
        } finally {
            $db->rollBack();
        }
        self::assertFalse($db->fetchOne($number));
        self::assertSame($before, $db->fetchOne($counter));

        // Only SQLite can also run the entire upgrade on an isolated in-memory database.
        if (!$db->getDatabasePlatform() instanceof SQLitePlatform) {
            return;
        }
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE app_user (id TEXT PRIMARY KEY, created_at TEXT, profiles TEXT)');
        $db->executeStatement('CREATE TABLE customer (id TEXT PRIMARY KEY, created_at TEXT)');
        $db->executeStatement("INSERT INTO customer VALUES ('same', '2020'), ('first', '2019')");
        $db->executeStatement("INSERT INTO app_user VALUES ('same', '2020', '[\"ROLE_CUSTOMER\",\"ROLE_ADMIN\"]'), ('staff', '2018', '[]')");
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $version = new Version(\DoctrineMigrations\Core\Version20261226160000::class);
        $class = $factory->getMigrationRepository()->getMigration($version)->getMigration()::class;
        $migration = new $class($db, new NullLogger());
        $schema = $db->createSchemaManager()->introspectSchema();
        $migration->up($schema);

        foreach ($migration->getSql() as $query) {
            $db->executeStatement($query->getStatement());

            if (str_starts_with($query->getStatement(), 'INSERT INTO customer_number_counter')) {
                $db->executeStatement("INSERT INTO customer VALUES ('late', '2022')");
                $db->executeStatement("UPDATE app_user SET profiles = '[\"ROLE_CUSTOMER\"]' WHERE id = 'staff'");
            }
        }

        // Hide each late write in turn so both source checks must independently refuse the upgrade.
        $cleanup = ["DELETE FROM customer WHERE id = 'late'", "UPDATE app_user SET profiles = '[]' WHERE id = 'staff'"];

        foreach ($cleanup as $statement) {
            $db->beginTransaction();

            try {
                $db->executeStatement($statement);
                $migration->postUp($schema);
                self::fail('An unnumbered owner was missed.');
            } catch (AbortMigration $failure) {
                self::assertStringContainsString('missing after backfill', $failure->getMessage());
            } finally {
                $db->rollBack();
            }
        }

        foreach ($cleanup as $statement) {
            $db->executeStatement($statement);
        }
        $migration->postUp($schema);
        self::assertSame([['10001', 'record', 'first'], ['10002', 'legacy', 'same'], ['10003', 'record', 'same']], $db->fetchAllNumeric('SELECT issued, origin, owner_id FROM customer_number ORDER BY issued'));
        $grant = "UPDATE app_user SET profiles = '[\"ROLE_CUSTOMER\"]' WHERE id = 'staff'";
        $db->executeStatement($grant);
        $db->executeStatement("UPDATE app_user SET profiles = '[]' WHERE id = 'staff'");
        $db->executeStatement($grant);
        self::assertSame(['10004'], $db->fetchFirstColumn("SELECT issued FROM customer_number WHERE owner_id = 'staff'"));
        $db->beginTransaction();
        $db->executeStatement("INSERT INTO customer VALUES ('abort', '2021')");
        $db->rollBack();
        self::assertSame(10004, (int) $db->fetchOne('SELECT last_value FROM customer_number_counter'));
        $db->executeStatement('UPDATE customer_number_counter SET last_value = 9223372036854775807');

        try {
            $db->executeStatement("INSERT INTO customer VALUES ('overflow', '2022')");
            self::fail('Counter wrapped.');
        } catch (\Doctrine\DBAL\Exception\DriverException) {
            self::assertSame(2, (int) $db->fetchOne('SELECT COUNT(*) FROM customer'));
            self::assertSame(4, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_number'));
        }
    }

    public function testFunctionUpgradePreservesExistingPeopleAndRefusesLoss(): void
    {
        self::bootKernel();
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $version = new Version(\DoctrineMigrations\Core\Version20261226173000::class);
        $class = $factory->getMigrationRepository()->getMigration($version)->getMigration()::class;
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE customer_person (id TEXT PRIMARY KEY, customer_id TEXT)');
        $db->executeStatement("INSERT INTO customer_person VALUES ('old', 'company')");
        $migration = new $class($db, new NullLogger());
        $migration->up($db->createSchemaManager()->introspectSchema());

        foreach ($migration->getSql() as $query) {
            $db->executeStatement($query->getStatement());
        }
        self::assertSame(['old', 'company', null], $db->fetchNumeric('SELECT id, customer_id, job_function FROM customer_person'));
        $db->executeStatement("UPDATE customer_person SET job_function = 'Purchasing'");
        $this->expectException(AbortMigration::class);
        $migration->down($db->createSchemaManager()->introspectSchema());
    }

    public function testFilteredTablesMatchThePersonContract(): void
    {
        self::bootKernel();
        $db = self::getContainer()->get(Connection::class);
        $manager = $db->createSchemaManager();
        $customer = $manager->introspectTableByUnquotedName('customer');
        $this->columns($customer, [
            'id'                          => 36, 'kind' => 8, 'company_name' => -100, 'vat_id' => -20, 'source' => 8, 'shared_at' => '?date',
            'main_person_id'              => -36, 'trashed_at' => '?date', 'status' => 11, 'default_billing_address_id' => -36,
            'default_shipping_address_id' => -36, 'revision' => 'counter', 'created_at' => 'date', 'updated_at' => 'date',
        ]);
        $this->index($customer, 'idx_cust_state_created', 'status', 'created_at', 'id');
        $this->index($customer, 'idx_cust_main_person', 'main_person_id');
        $this->link($customer, 'fk_cust_main_person', 'main_person_id', 'customer_person', ReferentialAction::SET_NULL);

        foreach (['billing', 'shipping'] as $kind) {
            $this->index($customer, 'idx_cust_' . $kind, 'default_' . $kind . '_address_id');
            $this->link($customer, 'fk_cust_default_' . $kind, 'default_' . $kind . '_address_id', 'customer_address', ReferentialAction::SET_NULL);
        }
        $person = $manager->introspectTableByUnquotedName('customer_person');
        $this->columns($person, [
            'id'     => 36, 'customer_id' => 36, 'email' => -254, 'first_name' => -100, 'last_name' => -100,
            'locale' => 5, 'profile_source' => 8, 'shared_at' => '?date', 'verified_at' => '?date', 'held_since' => '?date', 'job_function' => -100, 'created_at' => 'date', 'updated_at' => 'date',
        ]);
        $this->index($person, 'uniq_cust_person_email', 'email');
        $this->index($person, 'idx_cust_person_customer', 'customer_id', 'created_at', 'id');
        $this->link($person, 'fk_cust_person_customer', 'customer_id', 'customer', ReferentialAction::CASCADE);
        $contact = $manager->introspectTableByUnquotedName('customer_contact');
        $this->columns($contact, [
            'id'     => 36, 'customer_id' => 36, 'person_id' => -36, 'kind' => 8, 'value' => 254, 'label' => -60,
            'source' => 8, 'shared_at' => '?date', 'created_at' => 'date', 'updated_at' => 'date',
        ]);
        $this->index($contact, 'idx_cust_contact_customer', 'customer_id', 'created_at', 'id');
        $this->index($contact, 'idx_cust_contact_person', 'person_id');
        $this->index($contact, 'idx_cust_contact_value', 'kind', 'value');
        $this->link($contact, 'fk_cust_contact_customer', 'customer_id', 'customer', ReferentialAction::CASCADE);
        $this->link($contact, 'fk_cust_contact_person', 'person_id', 'customer_person', ReferentialAction::CASCADE);

        if ($db->getDatabasePlatform() instanceof MariaDBPlatform) {
            self::assertSame('utf8mb4_bin', $person->getColumn('email')->getCollation());
            self::assertSame('utf8mb4_bin', $contact->getColumn('value')->getCollation());
        }
        $address = $manager->introspectTableByUnquotedName('customer_address');
        $this->columns($address, [
            'id'         => 36, 'customer_id' => 36, 'source' => 8, 'shared_at' => '?date',
            'created_at' => 'date', 'updated_at' => 'date', 'postal' => 'json',
        ]);
        $this->index($address, 'idx_cust_addr_customer', 'customer_id', 'created_at', 'id');
        $this->index($address, 'IDX_1193CB3F9395C3F3', 'customer_id');
        $this->link($address, 'fk_cust_addr_customer', 'customer_id', 'customer', ReferentialAction::CASCADE);
        $account = $manager->introspectTableByUnquotedName('customer_account');
        $this->columns($account, [
            'id'               => 36, 'person_id' => 36, 'password_hash' => -255, 'status' => 11, 'deactivated_from' => -11,
            'security_version' => 'counter', 'version' => 'counter', 'invited_at' => '?date', 'confirmed_at' => '?date',
            'last_login_at'    => '?date', 'created_at' => 'date',
        ]);
        $this->index($account, 'uniq_cust_account_person', 'person_id');
        $this->link($account, 'fk_cust_account_person', 'person_id', 'customer_person', ReferentialAction::CASCADE);
    }

    public function testAccentsStayDistinctAndDeletingOneAddressClearsBothDefaults(): void
    {
        self::bootKernel();
        // SQLite ignores PRAGMA foreign_keys inside the test transaction.
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());

        if ($db->getDatabasePlatform() instanceof SQLitePlatform) {
            $db->executeStatement('PRAGMA foreign_keys = ON');
        }
        $db->beginTransaction();

        try {
            $dates = ['created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00'];

            foreach (['one' => 'jose@example.org', 'two' => 'josé@example.org'] as $id => $email) {
                $db->insert('customer', ['id' => $id, 'kind' => 'person', 'source' => 'staff', 'status' => 'active'] + $dates);
                $db->insert('customer_person', ['id' => 'person-' . $id, 'customer_id' => $id, 'email' => $email, 'locale' => 'en', 'profile_source' => 'staff'] + $dates);
            }
            self::assertSame(2, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_person'));
            $db->insert('customer_address', ['id' => 'both', 'customer_id' => 'one', 'source' => 'staff', 'postal' => '{}'] + $dates);
            $defaults = ['default_billing_address_id' => 'both', 'default_shipping_address_id' => 'both'];
            self::assertSame(1, $db->update('customer', $defaults, ['id' => 'one']));
            self::assertSame(1, $db->delete('customer_address', ['id' => 'both']));
            self::assertSame([null, null], $db->fetchNumeric("SELECT default_billing_address_id, default_shipping_address_id FROM customer WHERE id = 'one'"));

            $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
            self::assertInstanceOf(DependencyFactory::class, $factory);
            $version = new Version('DoctrineMigrations\Core\Version20261222200200');
            $class = $factory->getMigrationRepository()->getMigration($version)->getMigration()::class;
            $migration = new $class($db, new NullLogger());
            $this->expectException(AbortMigration::class);
            $migration->down($db->createSchemaManager()->introspectSchema());
        } finally {
            $db->rollBack();
            $db->close();
        }
    }

    /** @param array<string, int|string> $fields Negative lengths denote nullable strings. */
    private function columns(Table $table, array $fields): void
    {
        self::assertCount(count($fields), $table->getColumns());
        $primary = $table->getPrimaryKeyConstraint();
        self::assertNotNull($primary);
        self::assertCount(1, $primary->getColumnNames());
        self::assertSame('id', $primary->getColumnNames()[0]->getIdentifier()->getValue());

        foreach ($fields as $name => $type) {
            $column = $table->getColumn($name);
            self::assertSame(is_int($type) ? $type > 0 : '?date' !== $type, $column->getNotnull(), $name);

            if (is_int($type)) {
                self::assertSame(Types::STRING, $column->getTypeName());
                self::assertSame(abs($type), $column->getLength());
            } elseif ('counter' === $type) {
                self::assertSame(Types::INTEGER, $column->getTypeName());
                self::assertSame('1', (string) $column->getDefault());
            } elseif ('json' === $type) {
                self::assertContains($column->getTypeName(), [Types::JSON, Types::TEXT]);
            } else {
                self::assertSame(Types::DATETIME_MUTABLE, $column->getTypeName());
            }
        }
    }

    private function index(Table $table, string $name, string ...$columns): void
    {
        $index = $table->getIndex($name);
        self::assertSame(str_starts_with($name, 'uniq_'), IndexType::UNIQUE === $index->getType());
        self::assertSame($columns, array_map(
            static fn (IndexedColumn $column): string => $column->getColumnName()->getIdentifier()->getValue(),
            $index->getIndexedColumns(),
        ));
    }

    private function link(Table $table, string $name, string $column, string $target, ReferentialAction $deleted): void
    {
        $key = $table->getForeignKey($name);
        self::assertSame($column, $key->getReferencingColumnNames()[0]->getIdentifier()->getValue());
        self::assertSame($target, $key->getReferencedTableName()->getUnqualifiedName()->getValue());
        self::assertSame('id', $key->getReferencedColumnNames()[0]->getIdentifier()->getValue());
        self::assertSame($deleted, $key->getOnDeleteAction());
    }
}
