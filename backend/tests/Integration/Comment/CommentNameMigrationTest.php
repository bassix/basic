<?php

declare(strict_types=1);

namespace App\Tests\Integration\Comment;

use App\Core\Comment\Domain\Comment;
use App\Core\Shared\Domain\AccountName;
use App\Tests\Support\CustomerNumberRegister;
use App\Tests\Support\RunsMigrations;
use App\Tests\Support\TableSnapshot;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\AbstractSchemaManager;
use Doctrine\DBAL\Schema\ColumnEditor;
use Doctrine\DBAL\Schema\Comparator;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\SchemaConfig;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\Migrations\AbstractMigration;
use Doctrine\Migrations\Configuration\Connection\ExistingConnection;
use Doctrine\Migrations\Configuration\Migration\ExistingConfiguration;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Exception\AbortMigration;
use Doctrine\Migrations\Exception\IrreversibleMigration;
use Doctrine\Migrations\MigratorConfiguration;
use Doctrine\Migrations\Query\Query;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class CommentNameMigrationTest extends KernelTestCase
{
    use RunsMigrations;

    private const string VERSION = \DoctrineMigrations\Core\Version20261205120000::class;
    private const int LEGACY_NAME_LENGTH = 60;

    public function testSelectedEngineOperatorRollbackRestoresTheWholeSchemaAndHonoursTheIrreversibleFence(): void
    {
        self::bootKernel();
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM post_comment'), 'Refuse existing discussions.');
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_number WHERE origin IS NOT NULL'), 'Refuse existing owners.');
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_number_change'), 'Refuse existing corrections.');
        $counter = $db->fetchOne('SELECT last_value FROM customer_number_counter WHERE singleton = 1');
        $reservations = $db->fetchAllNumeric('SELECT issued, origin, owner_id FROM customer_number ORDER BY issued');
        $before = $db->createSchemaManager()->introspectSchema();
        $versions = $db->fetchFirstColumn('SELECT version FROM doctrine_migration_versions ORDER BY version');
        $db->insert('page', ['id' => 'comment-migration-post', 'node_id' => 'comment-migration-node', 'type' => 'post', 'updated_at' => '2031-01-01 00:00:00']);
        $page = $db->fetchAssociative('SELECT id, node_id, type, updated_at FROM page WHERE id = ?', ['comment-migration-post']);

        // This historical round trip requires an empty register. Isolate only retired fixtures.
        CustomerNumberRegister::forgetRetired($db);

        try {
            $this->migrateAlias($db, \DoctrineMigrations\Core\Version20261201224500::class);
            $legacy = $db->createSchemaManager()->introspectSchema();

            foreach (['customer_number', 'customer_number_counter', 'customer_number_change'] as $table) {
                self::assertTrue($before->hasTable($table), $table);
                self::assertFalse($legacy->hasTable($table), $table);
            }
            self::assertFalse($legacy->hasTable('post_comment'));
            self::assertFalse($legacy->getTable('page')->hasColumn('comments_open'));
            self::assertFalse($legacy->getTable('settings')->hasColumn('comments_default_open'));
            $this->migrateAlias($db, 'latest');

            $this->migrateAlias($db, \DoctrineMigrations\Core\Version20261205110000::class);
            self::assertSame(self::LEGACY_NAME_LENGTH, $db->createSchemaManager()->introspectTableByUnquotedName('post_comment')->getColumn('author_name')->getLength());
            $this->migrateAlias($db, \DoctrineMigrations\Core\Version20261205100000::class);
            self::assertFalse($db->createSchemaManager()->introspectTableByUnquotedName('settings')->hasColumn('comments_default_open'));
            $this->migrateAlias($db, \DoctrineMigrations\Core\Version20261201224500::class);
            // Compare two database introspections, retaining namespace and table-option metadata.
            $diff = $db->createSchemaManager()->createComparator()->compareSchemas($legacy, $db->createSchemaManager()->introspectSchema());
            self::assertTrue($diff->isEmpty(), implode("\n", $db->getDatabasePlatform()->getAlterSchemaSQL($diff)));
            self::assertSame($page, $db->fetchAssociative('SELECT id, node_id, type, updated_at FROM page WHERE id = ?', ['comment-migration-post']));

            $this->migrateAlias($db, 'latest');

            // `first` removes dependants in reverse version order, then refuses at the existing erasure fence.
            // N1 is never reached while a later version remains applied; recovery uses the same operator path.
            try {
                $this->migrateAlias($db, 'first');
                self::fail('Erasure evidence must prevent rollback into the v4 base migration.');
            } catch (IrreversibleMigration $exception) {
                self::assertStringContainsString('Private reset-mail erasure evidence', $exception->getMessage());
                $diff = $db->createSchemaManager()->createComparator()->compareSchemas($legacy, $db->createSchemaManager()->introspectSchema());
                self::assertTrue($diff->isEmpty(), implode("\n", $db->getDatabasePlatform()->getAlterSchemaSQL($diff)));
                self::assertSame($page, $db->fetchAssociative('SELECT id, node_id, type, updated_at FROM page WHERE id = ?', ['comment-migration-post']));
            }
            $this->migrateAlias($db, 'latest');
            $diff = $db->createSchemaManager()->createComparator()->compareSchemas($before, $db->createSchemaManager()->introspectSchema());
            self::assertTrue($diff->isEmpty(), implode("\n", $db->getDatabasePlatform()->getAlterSchemaSQL($diff)));
            self::assertSame($versions, $db->fetchFirstColumn('SELECT version FROM doctrine_migration_versions ORDER BY version'));
        } finally {
            try {
                $this->migrateAlias($db, 'latest');
                $db->delete('page', ['id' => 'comment-migration-post']);
                // Earlier concurrency tests can leave retired numbers. Only a backup can restore them.
                self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_number'));

                foreach ($reservations as [$issued]) {
                    $db->insert('customer_number', ['issued' => $issued]);
                }
                $db->update('customer_number_counter', ['last_value' => $counter], ['singleton' => 1]);
            } finally {
                $db->close();
            }
        }
        $catalog = match (true) {
            $db->getDatabasePlatform() instanceof SQLitePlatform     => "SELECT name FROM sqlite_master WHERE type = 'trigger'",
            $db->getDatabasePlatform() instanceof PostgreSQLPlatform => 'SELECT trigger_name FROM information_schema.triggers WHERE trigger_schema = current_schema()',
            default                                                  => 'SELECT trigger_name FROM information_schema.triggers WHERE trigger_schema = DATABASE()',
        };
        $triggers = ['number_legacy_insert', 'number_legacy_update', 'number_legacy_delete', 'number_record_insert', 'number_record_delete'];
        self::assertSame([], array_diff($triggers, $db->fetchFirstColumn($catalog)));
        self::assertSame($counter, $db->fetchOne('SELECT last_value FROM customer_number_counter WHERE singleton = 1'));
        self::assertSame($reservations, $db->fetchAllNumeric('SELECT issued, origin, owner_id FROM customer_number ORDER BY issued'));
    }

    public function testTheUpgradeMatchesTheMappingOnEverySupportedPlatform(): void
    {
        $expected = $this->mappedSchema();
        $legacy = $this->legacySchema($expected);
        $class = $this->migrationClass();

        foreach ([new MariaDBPlatform(), new PostgreSQLPlatform(), new SQLitePlatform()] as $platform) {
            $comparator = new Comparator($platform);
            $manager = self::createStub(AbstractSchemaManager::class);
            $manager->method('createComparator')->willReturn($comparator);
            $manager->method('createSchemaConfig')->willReturn(new SchemaConfig());
            $db = self::createStub(Connection::class);
            $db->method('getDatabasePlatform')->willReturn($platform);
            $db->method('createSchemaManager')->willReturn($manager);
            $migration = new $class($db, new NullLogger());
            $migration->up($legacy);
            $sql = array_map(static fn (Query $query): string => $query->getStatement(), $migration->getSql());
            self::assertNotEmpty($sql, $platform::class);
            self::assertSame($platform->getAlterSchemaSQL($comparator->compareSchemas($legacy, $expected)), $sql);
        }
    }

    public function testReplayKeepsExistingRowsAndRefusesALossyDowngrade(): void
    {
        $expected = $this->mappedSchema();
        $legacy = $this->legacySchema($expected);
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);

        try {
            foreach ($legacy->toSql($db->getDatabasePlatform()) as $sql) {
                $db->executeStatement($sql);
            }
            $db->insert('post_comment', [
                'id'           => 'legacy-comment',
                'post_id'      => 'post',
                'post_title'   => 'Existing post',
                'locale'       => 'en',
                'author_kind'  => 'guest',
                'author_name'  => str_repeat('李', self::LEGACY_NAME_LENGTH),
                'author_email' => 'retained@example.invalid',
                'message'      => 'Retained comment text',
                'content_hash' => hash('sha256', 'Retained comment text'),
                'status'       => 'pending',
                'created_at'   => '2026-12-01 10:00:00',
                'status_at'    => '2026-12-01 10:00:00',
            ]);
            $before = TableSnapshot::table($db, 'post_comment');
            $this->migrate($db, self::VERSION, true);
            self::assertSame($before, TableSnapshot::table($db, 'post_comment'));
            $manager = $db->createSchemaManager();
            $table = $manager->introspectTableByUnquotedName('post_comment');
            self::assertTrue($manager->createComparator()->compareTables($table, $expected->getTable('post_comment'))->isEmpty());
            $longName = str_repeat('李', AccountName::MAX_LENGTH);
            $db->update('post_comment', ['author_name' => $longName], ['id' => 'legacy-comment']);

            try {
                $this->migrate($db, self::VERSION, false);
                self::fail('A downgrade must never truncate an author name.');
            } catch (AbortMigration) {
                self::assertSame($longName, $db->fetchOne('SELECT author_name FROM post_comment'));
                $column = $manager->introspectTableByUnquotedName('post_comment')->getColumn('author_name');
                self::assertSame(AccountName::MAX_LENGTH, $column->getLength());
            }
            $db->update('post_comment', ['author_name' => $before[0]['author_name']], ['id' => 'legacy-comment']);
            $this->migrate($db, self::VERSION, false);
            $column = $manager->introspectTableByUnquotedName('post_comment')->getColumn('author_name');
            self::assertSame(self::LEGACY_NAME_LENGTH, $column->getLength());
            $this->migrate($db, self::VERSION, true);
            self::assertSame($before, TableSnapshot::table($db, 'post_comment'));
        } finally {
            $db->close();
        }
    }

    private function mappedSchema(): Schema
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $schema = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(Comment::class)]);
        self::assertSame(AccountName::MAX_LENGTH, $schema->getTable('post_comment')->getColumn('author_name')->getLength());

        return $schema;
    }

    private function legacySchema(Schema $schema): Schema
    {
        return $schema->edit()->modifyTableByUnquotedName('post_comment', static function (TableEditor $table): void {
            $table->modifyColumnByUnquotedName('author_name', static function (ColumnEditor $column): void {
                $column->setLength(self::LEGACY_NAME_LENGTH);
            });
        })->create();
    }

    /** @return class-string<AbstractMigration> */
    private function migrationClass(): string
    {
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);

        return $factory->getMigrationRepository()->getMigration(new Version(self::VERSION))->getMigration()::class;
    }

    private function migrateAlias(Connection $db, string $alias): void
    {
        $configured = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $configured);
        $factory = DependencyFactory::fromConnection(new ExistingConfiguration($configured->getConfiguration()), new ExistingConnection($db));
        // The isolated connection still needs the application listeners that prepare streaming migrations.
        $factory->setService(\Doctrine\Migrations\EventDispatcher::class, $configured->getEventDispatcher());
        $version = $factory->getVersionAliasResolver()->resolveVersionAlias($alias);

        try {
            $plan = $factory->getMigrationPlanCalculator()->getPlanUntilVersion($version);

            $factory->getMigrator()->migrate($plan, new MigratorConfiguration());
        } finally {
            // MariaDB's implicit DDL commits must not leave DBAL nesting state for the next migration.
            $db->close();
        }
    }
}
