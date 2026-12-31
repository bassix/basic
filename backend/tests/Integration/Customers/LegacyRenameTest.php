<?php

declare(strict_types=1);

namespace App\Tests\Integration\Customers;

use App\Tests\Support\RunsMigrations;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Schema\ForeignKeyConstraint\ReferentialAction;
use Doctrine\DBAL\Schema\Index\IndexedColumn;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** Inspect the migration chain of the selected SQLite, MariaDB or PostgreSQL test database. */
#[Group('critical')]
final class LegacyRenameTest extends KernelTestCase
{
    use RunsMigrations;

    private const string VERSION = 'DoctrineMigrations\\Core\\Version';

    public function testRenamePreservesTheAddressBookAndItsDefault(): void
    {
        self::bootKernel();
        // DDL can commit implicitly on MariaDB. Keep it outside DAMA's transaction.
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $manager = $db->createSchemaManager();
        $before = $manager->introspectSchema();
        // The persons of a customer came later and stand on the tables that go here.
        $this->migrate($db, self::VERSION . '20261225233000', false);

        try {
            $this->migrate($db, self::VERSION . '20261222200200', false);
            $this->migrate($db, self::VERSION . '20261222200100', false);
            $db->insert('app_user', [
                'id'     => 'owner', 'email' => 'owner@example.invalid', 'profiles' => '["ROLE_CUSTOMER"]',
                'status' => 'active', 'locale' => 'en', 'security_version' => 1, 'created_at' => '2031-03-01 10:00:00',
            ]);
            $db->insert('customer', ['user_id' => 'owner', 'revision' => 'original']);

            foreach (['first', 'second'] as $id) {
                $db->insert('customer_address', ['id' => $id, 'user_id' => 'owner', 'created_at' => '2031-03-01 10:00:00', 'postal' => '{}']);
            }
            $db->update('customer', ['default_id' => 'second'], ['user_id' => 'owner']);
            $rows = $db->fetchAllAssociative('SELECT * FROM customer_address ORDER BY id');
            $this->migrate($db, self::VERSION . '20261222200100', true);
            self::assertSame($rows, $db->fetchAllAssociative('SELECT * FROM legacy_customer_address ORDER BY id'));
            self::assertSame(['user_id' => 'owner', 'revision' => 'original', 'default_id' => 'second'], $db->fetchAssociative('SELECT * FROM legacy_customer'));
        } finally {
            if (!$manager->introspectSchema()->hasTable('legacy_customer')) {
                $this->migrate($db, self::VERSION . '20261222200100', true);
            }
            $db->update('legacy_customer', ['default_id' => null], ['user_id' => 'owner']);
            $db->delete('legacy_customer_address', ['user_id' => 'owner']);
            $db->delete('legacy_customer', ['user_id' => 'owner']);
            $db->delete('customer_number', ['origin' => 'legacy', 'owner_id' => 'owner']);
            $db->delete('app_user', ['id' => 'owner']);

            if (!$manager->introspectSchema()->hasTable('customer')) {
                $this->migrate($db, self::VERSION . '20261222200200', true);
            }
            $this->migrate($db, self::VERSION . '20261225233000', true);
            $this->migrate($db, self::VERSION . '20261226173000', true);
            // Rebuilding customer drops its triggers. Keep the register and PostgreSQL functions.
            self::assertSame(2, $this->migrate($db, self::VERSION . '20261226160000', true, 'CREATE TRIGGER number_record_'));
        }
        $diff = $manager->createComparator()->compareSchemas($before, $manager->introspectSchema());
        $db->close();
        self::assertTrue($diff->isEmpty());
    }

    public function testTheUserKeyIsUniqueAndBothOwnershipLinksCascade(): void
    {
        self::bootKernel();
        $connection = self::getContainer()->get(Connection::class);
        self::assertInstanceOf(Connection::class, $connection);
        $schema = $connection->createSchemaManager();

        foreach (['legacy_customer' => 'app_user', 'legacy_customer_address' => 'legacy_customer'] as $name => $owner) {
            $table = $schema->introspectTableByUnquotedName($name);
            $primary = $table->getPrimaryKeyConstraint();
            self::assertNotNull($primary);
            self::assertCount(1, $primary->getColumnNames());
            self::assertSame('legacy_customer' === $name ? 'user_id' : 'id', $primary->getColumnNames()[0]->getIdentifier()->getValue());
            $keys = [];

            foreach ($table->getForeignKeys() as $key) {
                $keys[$key->getReferencedTableName()->getUnqualifiedName()->getValue()] = $key;
            }

            if ('legacy_customer' === $name) {
                self::assertSame(ReferentialAction::SET_NULL, $keys['legacy_customer_address']->getOnDeleteAction());
                self::assertSame('fk_customer_default_address', $keys['legacy_customer_address']->getObjectName()?->getIdentifier()->getValue());
                unset($keys['legacy_customer_address']);
            } else {
                $index = $table->getIndex('idx_customer_address_owner');
                self::assertSame(['user_id', 'created_at', 'id'], array_map(
                    static fn (IndexedColumn $column): string => $column->getColumnName()->getIdentifier()->getValue(),
                    $index->getIndexedColumns(),
                ));
            }
            self::assertCount(1, $keys);
            self::assertSame('user_id', $keys[$owner]->getReferencingColumnNames()[0]->getIdentifier()->getValue());
            self::assertSame('app_user' === $owner ? 'id' : 'user_id', $keys[$owner]->getReferencedColumnNames()[0]->getIdentifier()->getValue());
            self::assertSame(ReferentialAction::CASCADE, $keys[$owner]->getOnDeleteAction());
        }
    }
}
