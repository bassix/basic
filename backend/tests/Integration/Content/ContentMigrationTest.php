<?php

declare(strict_types=1);

namespace App\Tests\Integration\Content;

use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Content\Application\ContentModel;
use App\Core\Content\Infrastructure\Persistence\ContentSchema;
use App\Core\Content\Infrastructure\Persistence\DbalBlockStore;
use App\Core\Content\Infrastructure\Persistence\DbalContentStore;
use App\Core\Content\Infrastructure\Persistence\DbalPagePaths;
use App\Core\Content\Infrastructure\Persistence\DbalPageStore;
use App\Core\Content\Infrastructure\Persistence\DevelopmentFixture;
use App\Core\Content\Infrastructure\Persistence\PageWriteScope;
use App\Core\Media\Application\MediaReferences;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Seeder;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Infrastructure\Persistence\DbalTreeRootStore;
use App\Core\Shared\Infrastructure\Persistence\DbalTreeStore;
use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\ReservedPaths;
use App\Core\Site\Infrastructure\Persistence\DoctrineNavigationStore;
use App\Core\Site\Infrastructure\Persistence\DoctrinePageStore;
use App\Core\Site\Infrastructure\StructureEntryPaths;
use App\Tests\Support\CustomerNumberRegister;
use App\Tests\Support\FixedClock;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Exception\DriverException;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\Index\IndexedColumn;
use Doctrine\DBAL\Schema\Name\UnqualifiedName;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\Configuration\Connection\ExistingConnection;
use Doctrine\Migrations\Configuration\Migration\ExistingConfiguration;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\MigratorConfiguration;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use DoctrineMigrations\Core\Version20261127010000;
use DoctrineMigrations\Core\Version20261128160000;
use DoctrineMigrations\Core\Version20261129160000;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;

#[Group('content-v4')]
#[Group('critical')]
#[Group('serial')]
final class ContentMigrationTest extends KernelTestCase
{
    private const string ROOT = '00000000-0000-4000-8000-000000000001';
    private const string FIRST = '00000000-0000-4000-8000-000000000002';
    private const string LAST = '00000000-0000-4000-8000-000000000003';
    private const string SURVIVOR = '00000000-0000-4000-8000-000000000004';
    private const string OTHER = '00000000-0000-4000-8000-000000000005';
    private const string EDITOR = '00000000-0000-4000-8000-000000000006';

    public function testFullSelectedEngineSchemaRoundTripRetainsLegacyRowsAndRemovesOnlyV4Rows(): void
    {
        self::bootKernel();
        // Like MediaMigrationTest, use a fresh connection outside DAMA: MariaDB DDL commits implicitly.
        // This is the test database selected by the harness, never a development or shared stack.
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $before = $db->createSchemaManager()->introspectSchema();
        self::assertGreaterThan(40, \count($before->getTables()), 'Exercise the full migrated application schema.');

        $migration = 'core/Version20261127010000.php';
        $sqlite = file_get_contents(__DIR__ . '/../../../migrations/sqlite/' . $migration);

        foreach (['mariadb', 'postgresql'] as $engine) {
            self::assertSame($sqlite, file_get_contents(__DIR__ . '/../../../migrations/' . $engine . '/' . $migration));
        }

        foreach (ContentSchema::TABLES as $table) {
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table), 'Refuse nonempty v4 tables.');
        }
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM post_comment'), 'Refuse nonempty dependent comments.');
        $catalogRevision = (int) $db->fetchOne('SELECT revision FROM managed_page_catalog WHERE id = 1');
        $originalTrees = $db->fetchAllKeyValue('SELECT tree_key, revision FROM tree_key WHERE tree_key IN (?, ?)', ['nav:main', 'test:n1-other']);
        $originalNodes = $db->fetchAllAssociative('SELECT * FROM tree_node WHERE tree_key IN (?, ?)', ['nav:main', 'test:n1-other']);
        // Historical rollback needs an empty register. Isolate only retired fixtures of earlier tests.
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_number WHERE origin IS NOT NULL'));
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_number_change'));
        $retired = $db->fetchFirstColumn('SELECT issued FROM customer_number ORDER BY issued');
        $counter = $db->fetchOne('SELECT last_value FROM customer_number_counter');
        CustomerNumberRegister::forgetRetired($db);
        $up = true;

        try {
            $this->migrate($db, false);
            $up = false;
            $legacy = $db->createSchemaManager()->introspectSchema();
            $next = ContentSchema::up($legacy);

            foreach ([new MariaDBPlatform(), new PostgreSQLPlatform(), new SQLitePlatform()] as $platform) {
                self::assertNotEmpty($next->toSql($platform), $platform::class);
                self::assertNotEmpty(ContentSchema::down($next)->toSql($platform), $platform::class);
            }

            // Real legacy rows in shared storage survive both directions; only v4-owned rows disappear.
            $db->insert('navigation_entry', ['id' => 'n1-legacy-entry', 'labels' => '{"en":"Retained"}', 'target_type' => 'group', 'target_value' => '', 'visible' => 1, 'new_tab' => 0]);
            $this->sharedRows($db, 'n1-legacy');
            $em = new EntityManager($db, self::getContainer()->get(EntityManagerInterface::class)->getConfiguration());
            $trees = new Trees(new DbalTreeStore($em, new DoctrineTransaction($em), new LockFactory(new InMemoryStore())));
            $trees->run('nav:main', static function () use ($trees): void {
                $trees->insertChild('nav:main', self::ROOT);
                $trees->insertChild('nav:main', self::FIRST, self::ROOT);
                $trees->insertChild('nav:main', self::LAST, self::ROOT);
                $trees->insertChild('nav:main', self::SURVIVOR);
            });
            $trees->insertChild('test:n1-other', self::OTHER);
            $legacyQueries = [
                'navigation_entry'       => 'SELECT * FROM navigation_entry ORDER BY id',
                'tree_node'              => 'SELECT * FROM tree_node ORDER BY id',
                'other_tree_revision'    => "SELECT * FROM tree_key WHERE tree_key = 'test:n1-other'",
                'content_block'          => 'SELECT * FROM content_block ORDER BY block_id',
                'content_block_text'     => 'SELECT * FROM content_block_text ORDER BY block_id, locale',
                'content_language_state' => 'SELECT * FROM content_language_state ORDER BY content_id, locale',
                'content_snapshot'       => 'SELECT * FROM content_snapshot ORDER BY id',
            ];
            $legacyRows = array_map($db->fetchAllAssociative(...), $legacyQueries);
            $this->migrate($db, true);
            $up = true;
            self::assertSame('everyone', $db->fetchOne('SELECT access FROM navigation_entry WHERE id = ?', ['n1-legacy-entry']));
            self::assertSame('[]', $db->fetchOne('SELECT access_groups FROM navigation_entry WHERE id = ?', ['n1-legacy-entry']));
            $this->assertSchema($db->createSchemaManager()->introspectSchema());
            $db->insert('content', ['id' => 'n1-owned', 'name' => 'V4', 'type' => 'section', 'updated_at' => '2031-01-01 00:00:00']);
            $this->sharedRows($db, 'n1-owned');
            $db->update('content', ['name' => 'ÜbEr existing'], ['id' => 'n1-owned']);

            foreach ([false, true] as $upName) {
                $names = new Version20261129160000($db, new NullLogger());
                $upName ? $names->up($db->createSchemaManager()->introspectSchema()) : $names->down($db->createSchemaManager()->introspectSchema());

                foreach ($names->getSql() as $query) {
                    $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
                }
            }
            self::assertSame('über existing', $db->fetchOne('SELECT search_name FROM content WHERE id = ?', ['n1-owned']));

            foreach ([[null, null], ['page', 'entry']] as [$page, $entry]) {
                try {
                    $db->insert('page_path', ['page_id' => $page, 'entry_id' => $entry, 'locale' => 'en', 'path' => 'invalid', 'path_key' => hash('sha256', 'invalid'), 'current' => 1]);
                    self::fail('The database must reject an address without exactly one owner.');
                } catch (DriverException) {
                    self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM page_path'));
                }
            }

            $this->loadFixture($db, $trees, $em);
            self::assertSame(2, (int) $db->fetchOne('SELECT COUNT(*) FROM page'));
            // A later editor's page sits between legacy siblings, so raw deletion would leave gaps.
            $trees->run('nav:main', static function () use ($db, $trees): void {
                $trees->insertChild('nav:main', self::EDITOR, self::ROOT, self::LAST);
                $db->insert('navigation_entry', ['id' => self::EDITOR, 'labels' => '{"en":"Editor page"}', 'target_type' => 'managed', 'target_value' => 'n1-editor-page', 'visible' => 1, 'new_tab' => 0]);
                $db->insert('page', ['id' => 'n1-editor-page', 'node_id' => self::EDITOR, 'type' => 'page', 'updated_at' => '2031-01-01 00:00:00']);
                // Root reassignment must preserve this legacy child and restore its original root position.
                $trees->moveSubtree('nav:main', self::SURVIVOR, self::EDITOR);
            });
            self::assertSame([], $trees->check('nav:main'));

            $this->migrate($db, false);
            $up = false;
            // Compare database introspection with database introspection. Schema/Table editors omit namespace
            // metadata and an empty MariaDB table comment; neither is a physical migration difference.
            $restored = $db->createSchemaManager()->introspectSchema();
            $expectedSql = $legacy->toSql($db->getDatabasePlatform());
            $restoredSql = $restored->toSql($db->getDatabasePlatform());
            // PostgreSQL can enumerate equivalent foreign-key constraints in a different order.
            sort($expectedSql);
            sort($restoredSql);
            self::assertSame($expectedSql, $restoredSql);

            foreach ($legacyQueries as $table => $query) {
                self::assertSame($legacyRows[$table], $db->fetchAllAssociative($query), $table);
            }
            self::assertSame([], $trees->check('nav:main'));
            self::assertSame([], $trees->check('test:n1-other'));

            foreach (['content_block', 'content_language_state', 'content_snapshot'] as $table) {
                self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table . ' WHERE content_id = ?', ['n1-legacy']), $table);
                self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table . ' WHERE content_id = ?', ['n1-owned']), $table);
            }
            self::assertSame(['n1-legacy-block'], $db->fetchFirstColumn('SELECT block_id FROM content_block_text WHERE block_id LIKE ?', ['n1-%']));
            self::assertSame('{"en":"Retained"}', $db->fetchOne('SELECT labels FROM navigation_entry WHERE id = ?', ['n1-legacy-entry']));
            $this->migrate($db, true);
            $up = true;
            $after = $db->createSchemaManager()->introspectSchema();
            $diff = $db->createSchemaManager()->createComparator()->compareSchemas($before, $after);
            self::assertTrue($diff->isEmpty(), implode("\n", $db->getDatabasePlatform()->getAlterSchemaSQL($diff)));
        } finally {
            if ($up) {
                // Also remove fixture-owned shared rows if an assertion failed before the tested rollback.
                $this->migrate($db, false);
            }

            foreach (['n1-legacy', 'n1-owned'] as $id) {
                $db->delete('content_block_text', ['block_id' => $id . '-block']);

                foreach (['content_block', 'content_language_state', 'content_snapshot'] as $table) {
                    $db->delete($table, ['content_id' => $id]);
                }
            }
            $db->delete('navigation_entry', ['id' => 'n1-legacy-entry']);
            $db->delete('navigation_entry', ['id' => self::EDITOR]);
            $db->executeStatement('UPDATE tree_node SET parent_id = NULL WHERE parent_id = ?', [self::EDITOR]);

            foreach ([self::FIRST, self::LAST, self::ROOT, self::SURVIVOR, self::OTHER, self::EDITOR] as $id) {
                $db->delete('tree_node', ['id' => $id]);
            }

            foreach ($originalNodes as $node) {
                $db->update('tree_node', $node, ['id' => $node['id']]);
            }

            foreach (['nav:main', 'test:n1-other'] as $key) {
                if (isset($originalTrees[$key])) {
                    $db->update('tree_key', ['revision' => (int) $originalTrees[$key]], ['tree_key' => $key]);
                } else {
                    $db->delete('tree_key', ['tree_key' => $key]);
                }
            }
            $this->migrate($db, true);
            // The real fixture scope advances the route fence; retain the caller's coordination state.
            $db->update('managed_page_catalog', ['revision' => $catalogRevision], ['id' => 1]);

            foreach ($retired as $issued) {
                $db->insert('customer_number', ['issued' => $issued]);
            }
            $db->update('customer_number_counter', ['last_value' => $counter], ['singleton' => 1]);
            self::assertSame($retired, $db->fetchFirstColumn('SELECT issued FROM customer_number ORDER BY issued'));
            $db->close();
        }
    }

    private function loadFixture(Connection $db, Trees $trees, EntityManagerInterface $em): void
    {
        $container = self::getContainer();
        $model = new ContentModel('v4');
        $clock = new FixedClock('2031-01-01 00:00:00+00:00');
        $languages = new SiteLanguages(['en', 'de', 'fr']);
        $blocks = new DbalBlockStore($db);
        $validator = new BlockValidator($container->get(BlockCatalog::class), $blocks, $container->get(MediaReferences::class));
        $locks = new LockFactory(new InMemoryStore());
        $roots = new NavigationRoots(new DbalTreeRootStore($em, new DoctrineTransaction($em), $trees, $locks), $trees);
        $structure = new StructureEntryPaths($container->get(ReservedPaths::class), new DoctrinePageStore($em, $locks), $trees, $roots, new DoctrineNavigationStore($em), $container->get(MediaWriteLock::class));
        $scope = new PageWriteScope($structure, $db);
        $contents = new DbalContentStore($db, $blocks, $model, $validator, $languages, $clock, $scope, $container->get(MediaWriteLock::class));
        $paths = new DbalPagePaths(
            $db,
            $model,
            $structure,
            $scope,
            $clock,
            $container->get(\App\Core\Content\Infrastructure\Persistence\PublishedTypes::class),
        );
        $pages = new DbalPageStore($db, $paths, $model, $languages, $clock, $scope);
        // Site settings are outside this migration; all fixture content/Structure writes use the DDL connection.
        new DevelopmentFixture($db, $trees, $contents, $pages, $model, $clock, 'test', self::createStub(Seeder::class), $scope, $languages)->load();
    }

    private function assertSchema(Schema $schema): void
    {
        foreach (['page', 'content'] as $table) {
            self::assertTrue($schema->getTable($table)->hasColumn('updated_at'));
            self::assertTrue($schema->getTable($table)->getColumn('updated_at')->getNotnull());
        }

        foreach (['page_content' => ['idx_page_content_content', ['content_id']], 'page_category' => ['idx_page_category_term', ['term_id']], 'page_tag' => ['idx_page_tag_term', ['term_id']], 'page_language_state' => ['idx_page_language_due', ['state', 'publish_at']], 'page_snapshot' => ['idx_page_snapshot_history', ['page_id', 'locale', 'created_at']]] as $table => [$index, $columns]) {
            self::assertSame($columns, array_map(static fn (IndexedColumn $column): string => $column->getColumnName()->toString(), $schema->getTable($table)->getIndex($index)->getIndexedColumns()));
        }
        self::assertTrue($schema->getTable('page_snapshot')->hasColumn('teaser_media_id'));
        self::assertSame('', $schema->getTable('page_translation')->getColumn('eyebrow')->getDefault());
        self::assertFalse($schema->getTable('page_path')->getColumn('page_id')->getNotnull());
        self::assertFalse($schema->getTable('page_path')->getColumn('entry_id')->getNotnull());
        $primary = $schema->getTable('page_path')->getPrimaryKeyConstraint();
        self::assertNotNull($primary);
        self::assertSame(['locale', 'path_key'], array_map(static fn (UnqualifiedName $name): string => $name->toString(), $primary->getColumnNames()));
    }

    private function sharedRows(Connection $db, string $id): void
    {
        $db->insert('content_block', ['block_id' => $id . '-block', 'content_id' => $id, 'position' => 0, 'type' => 'text', 'type_version' => 1, 'shared' => '{}', 'omitted_in' => '[]']);
        $db->insert('content_block_text', ['block_id' => $id . '-block', 'locale' => 'en', 'fields' => '{"body":"Retained body"}']);
        $db->insert('content_language_state', ['content_id' => $id, 'locale' => 'en', 'state' => 'draft', 'version' => 1]);
        $db->insert('content_snapshot', ['id' => $id . '-snapshot', 'content_id' => $id, 'locale' => 'en', 'kind' => 'draft', 'blocks' => '[]', 'title' => 'Retained', 'slug' => 'retained', 'excerpt' => '', 'body_markdown' => '', 'noindex' => 0, 'nofollow' => 0, 'digest' => str_repeat('a', 64), 'created_at' => '2031-01-01 00:00:00']);
    }

    private function migrate(Connection $db, bool $up): void
    {
        $configured = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $configured);
        $factory = DependencyFactory::fromConnection(new ExistingConfiguration($configured->getConfiguration()), new ExistingConnection($db));
        // The isolated connection still needs the application listeners that prepare streaming migrations.
        $factory->setService(\Doctrine\Migrations\EventDispatcher::class, $configured->getEventDispatcher());

        if (!$up) {
            // This test invokes N1 directly, below irreversible release/erasure migrations. Operators cannot do that.
            // Unapply the reversible comments dependants through Doctrine first, including their version metadata.
            $plan = $factory->getMigrationPlanCalculator()->getPlanUntilVersion(new Version('DoctrineMigrations\\Core\\Version20261201224500'));
            $factory->getMigrator()->migrate($plan, new MigratorConfiguration());
            // N3's derived index outlives this N1-only schema round-trip; remove only placements whose pages are being dropped.
            $db->executeStatement('DELETE FROM page_public_content WHERE page_id IN (SELECT id FROM page)');
        }
        $migration = new Version20261127010000($db, new NullLogger());
        $schema = $db->createSchemaManager()->introspectSchema();
        $up ? $migration->up($schema) : $migration->down($schema);

        foreach ($migration->getSql() as $query) {
            $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
        }

        if ($up) {
            // Restore forward schema extensions too; the N1 round-trip must not leave the test database at an old physical version.
            foreach ([Version20261128160000::class, Version20261129160000::class] as $class) {
                $extension = new $class($db, new NullLogger());
                $extension->up($db->createSchemaManager()->introspectSchema());

                foreach ($extension->getSql() as $query) {
                    $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
                }
            }
            $latest = $factory->getVersionAliasResolver()->resolveVersionAlias('latest');
            $factory->getMigrator()->migrate($factory->getMigrationPlanCalculator()->getPlanUntilVersion($latest), new MigratorConfiguration());
        }
        // MariaDB DDL commits implicitly while Doctrine can retain a DBAL transaction nesting level.
        // Reconnect after schema work, before Trees::run() starts the next consumer transaction.
        $db->close();
    }
}
