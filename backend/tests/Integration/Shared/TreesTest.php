<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Shared\Domain\TreeKey;
use App\Core\Shared\Domain\TreeNode;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Shared\Infrastructure\Persistence\DbalTreeStore;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Logging\Middleware;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\DataProvider;
use Psr\Log\AbstractLogger;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Lock\LockFactory;

/** The same migrated-schema, transaction and randomized tests run on SQLite, MariaDB and PostgreSQL. */
final class TreesTest extends KernelTestCase
{
    private const string KEY = 'test:categories';

    public function testMappingMatchesMigrationsAndSqliteRollbackPreservesOtherData(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $manager = $em->getConnection()->createSchemaManager();
        $expected = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(TreeKey::class), $em->getClassMetadata(TreeNode::class)]);

        foreach (['tree_key', 'tree_node'] as $table) {
            self::assertTrue($manager->createComparator()->compareTables($manager->introspectTableByUnquotedName($table), $expected->getTable($table))->isEmpty(), $table);
        }

        if (!$em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform) {
            return; // Server rollback runs on the disposable three-engine probe; this regression targets SQLite's DDL ordering.
        }
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version('DoctrineMigrations\\Core\\Version20261107120645'))->getMigration()::class;
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('PRAGMA foreign_keys = ON');
        $db->executeStatement('CREATE TABLE synthetic_keep (id INTEGER PRIMARY KEY, value VARCHAR(30))');
        $db->insert('synthetic_keep', ['id' => 1, 'value' => 'preserve']);

        foreach (['up', 'down', 'up'] as $step => $direction) {
            $migration = new $class($db, new NullLogger());
            $before = $db->createSchemaManager()->introspectSchema();
            $schema = clone $before;

            if ('up' === $direction) {
                $migration->up($schema);
            } else {
                $migration->down($schema);
            }
            self::assertTrue($db->createSchemaManager()->createComparator()->compareSchemas($before, $schema)->isEmpty(), 'The executor must not append a second schema diff.');

            foreach ($migration->getSql() as $query) {
                $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
            }
            self::assertSame('preserve', $db->fetchOne('SELECT value FROM synthetic_keep WHERE id = 1'));
            self::assertSame('up' === $direction, $db->createSchemaManager()->tablesExist(['tree_key', 'tree_node']));

            if (0 === $step) {
                $db->insert('tree_key', ['tree_key' => self::KEY, 'revision' => 1]);
                $db->insert('tree_node', ['id' => $this->id(1), 'tree_key' => self::KEY, 'parent_id' => null, 'sort_order' => 0, 'lft' => 1, 'rgt' => 4, 'depth' => 0]);
                $db->insert('tree_node', ['id' => $this->id(2), 'tree_key' => self::KEY, 'parent_id' => $this->id(1), 'sort_order' => 0, 'lft' => 2, 'rgt' => 3, 'depth' => 1]);
            }
        }
        $db->close();
    }

    public function testWritesReadsPromotionAndIndependentTrees(): void
    {
        $trees = $this->trees();
        [$a, $b, $c, $d] = array_map($this->id(...), [1, 2, 3, 4]);
        $trees->run(self::KEY, function () use ($trees, $a, $b, $c, $d): void {
            $trees->insertChild(self::KEY, $a);
            $trees->insertChild(self::KEY, $b, $a);
            $trees->insertChild(self::KEY, $c, $b);
            $trees->insertSibling(self::KEY, $d, $b, before: true);
        });
        self::assertSame(1, (int) $this->db()->fetchOne('SELECT revision FROM tree_key WHERE tree_key = ?', [self::KEY]));
        $trees->insertChild('test:other', $this->id(9));
        $other = $this->db()->fetchAllAssociative('SELECT * FROM tree_node WHERE tree_key = ?', ['test:other']);
        self::assertSame([$a, $d, $b, $c], $this->ids($trees->subtree(self::KEY, $a)));
        self::assertSame([$a, $b], $this->ids($trees->ancestors(self::KEY, $c)));
        self::assertSame([$a, $b, $c], $this->ids($trees->breadcrumb(self::KEY, $c)));
        self::assertSame([], $trees->subtree('test:other', $a));
        $trees->moveSubtree(self::KEY, $b, null);
        $trees->reorder(self::KEY, null, [$b, $a]);
        $trees->delete(self::KEY, $b, TreeChildPolicy::Reassign, $d);
        self::assertSame([$a, $d, $c], $this->ids($trees->subtree(self::KEY, $a)));
        $trees->delete(self::KEY, $d, TreeChildPolicy::MoveUp);
        self::assertSame([$a, $c], $this->ids($trees->breadcrumb(self::KEY, $c)));
        self::assertSame([], $trees->check(self::KEY));
        self::assertSame($other, $this->db()->fetchAllAssociative('SELECT * FROM tree_node WHERE tree_key = ?', ['test:other']));
    }

    public function testEachTraversalUsesExactlyOneQuery(): void
    {
        $trees = $this->trees();
        $trees->insertChild(self::KEY, $this->id(1));
        $trees->insertChild(self::KEY, $this->id(2), $this->id(1));
        $logger = new class() extends AbstractLogger {
            public int $queries = 0;

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                if (isset($context['sql'])) {
                    ++$this->queries;
                }
            }
        };
        $db = $this->db();
        $counted = new Connection($db->getParams(), new Middleware($logger)->wrap($db->getDriver()));
        $em = new EntityManager($counted, self::getContainer()->get(EntityManagerInterface::class)->getConfiguration());
        $store = new DbalTreeStore($em, self::getContainer()->get(Transaction::class), self::getContainer()->get(LockFactory::class));
        $reads = new Trees($store);

        foreach ([[self::KEY], array_merge([self::KEY], array_map(static fn (int $i): string => 'test:root:' . $i, range(1, 32)))] as $keys) {
            $logger->queries = 0;
            self::assertCount(2, $reads->forests($keys)[self::KEY]);
            self::assertSame(1, $logger->queries, 'A catalog forest is batched independently of the root count.');
        }

        foreach ([fn (): array => $reads->nodes(self::KEY), fn (): array => $reads->subtree(self::KEY, $this->id(1)), fn (): array => $reads->ancestors(self::KEY, $this->id(2)), fn (): array => $reads->breadcrumb(self::KEY, $this->id(2))] as $read) {
            $logger->queries = 0;
            self::assertNotEmpty($read());
            self::assertSame(1, $logger->queries);
        }
    }

    public function testConsumerFailureRollsBackStructureAndReleasesTheLock(): void
    {
        $trees = $this->trees();
        $trees->insertChild(self::KEY, $this->id(1));
        $before = $this->db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id');

        try {
            $trees->run(self::KEY, function () use ($trees): never {
                $trees->insertChild(self::KEY, $this->id(2), $this->id(1));

                throw new \DomainException('Synthetic consumer failure.');
            });
        } catch (\DomainException $error) {
            self::assertSame('Synthetic consumer failure.', $error->getMessage());
        }
        self::assertSame($before, $this->db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id'));
        $lock = self::getContainer()->get(LockFactory::class)->createLock('tree:' . self::KEY, 900);
        self::assertTrue($lock->acquire());
        $lock->release();
    }

    public function testDestinationConflictRollsBackBothTrees(): void
    {
        $trees = $this->trees();
        $trees->insertChild(self::KEY, $this->id(1));
        $trees->insertChild('test:destination', $this->id(2));
        $before = $trees->forests([self::KEY, 'test:destination']);

        try {
            $trees->run(self::KEY, function () use ($trees): void {
                $trees->insertChild(self::KEY, $this->id(3));
                $trees->insertChild('test:destination', $this->id(4));
                $this->db()->executeStatement('UPDATE tree_key SET revision = revision + 1 WHERE tree_key = ?', ['test:destination']);
            }, 'test:destination');
            self::fail('Both writes must roll back.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::VersionConflict, $error->reason);
        }
        self::assertEquals($before, $trees->forests([self::KEY, 'test:destination']));
    }

    public function testRevisionConflictRollsBackEveryStructuralChange(): void
    {
        $trees = $this->trees();
        $trees->insertChild(self::KEY, $this->id(1));
        $before = $this->db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id');

        try {
            $trees->run(self::KEY, function () use ($trees): void {
                $trees->insertChild(self::KEY, $this->id(2), $this->id(1));
                // Force a stale revision at the final CAS, independently of lease timing.
                $this->db()->executeStatement('UPDATE tree_key SET revision = revision + 1 WHERE tree_key = ?', [self::KEY]);
            });
            self::fail('A stale revision must fail.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::VersionConflict, $error->reason);
            self::assertSame(409, $error->reason->status());
        }
        self::assertSame($before, $this->db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id'));
        self::assertSame(1, (int) $this->db()->fetchOne('SELECT revision FROM tree_key WHERE tree_key = ?', [self::KEY]));
    }

    /** @return iterable<string, array{string}> */
    public static function invalidChanges(): iterable
    {
        yield 'descendant cycle' => ['cycle'];

        yield 'parent from another tree' => ['parent'];

        yield 'anchor from another tree' => ['anchor'];

        yield 'duplicate sibling' => ['order'];
    }

    #[DataProvider('invalidChanges')]
    public function testInvalidChangesRollBackWithoutChangingEitherTree(string $operation): void
    {
        $trees = $this->trees();
        $trees->insertChild(self::KEY, $this->id(1));
        $trees->insertChild(self::KEY, $this->id(2), $this->id(1));
        $trees->insertChild('test:other', $this->id(9));
        $before = $this->db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id');
        $revisions = $this->db()->fetchAllAssociative('SELECT * FROM tree_key ORDER BY tree_key');

        try {
            match ($operation) {
                'cycle'  => $trees->moveSubtree(self::KEY, $this->id(1), $this->id(2)),
                'parent' => $trees->moveSubtree(self::KEY, $this->id(1), $this->id(9)),
                'anchor' => $trees->insertChild(self::KEY, $this->id(3), null, $this->id(9)),
                default  => $trees->reorder(self::KEY, null, [$this->id(1), $this->id(1)]),
            };
            self::fail('Invalid structural change accepted.');
        } catch (\DomainException) {
            self::assertSame($before, $this->db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id'));
            self::assertSame($revisions, $this->db()->fetchAllAssociative('SELECT * FROM tree_key ORDER BY tree_key'));
        }
    }

    public function testCommandsCheckRepairAndRefuseAdjacencyGuessing(): void
    {
        $trees = $this->trees();
        $trees->insertChild(self::KEY, $this->id(1));
        $trees->insertChild(self::KEY, $this->id(2), $this->id(1));
        self::assertNotNull(self::$kernel);
        $application = new Application(self::$kernel);
        $check = new CommandTester($application->find('tree:check'));
        $repair = new CommandTester($application->find('tree:rebuild'));
        self::assertSame(0, $check->execute(['key' => self::KEY]));
        $this->db()->update('tree_node', ['lft' => 99, 'rgt' => 99, 'depth' => 8], ['id' => $this->id(2)]);
        self::assertSame(1, $check->execute(['key' => self::KEY]));
        self::assertSame(0, $repair->execute(['key' => self::KEY]));
        self::assertSame(0, $check->execute(['key' => self::KEY]));
        $repaired = $this->db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id');
        self::assertSame(0, $repair->execute(['key' => self::KEY]));
        self::assertSame($repaired, $this->db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id'));
        // A physically valid FK cycle is still invalid adjacency and must never be repaired by guessing.
        $this->db()->update('tree_node', ['parent_id' => $this->id(2)], ['id' => $this->id(1)]);
        $corrupt = $this->db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id');
        self::assertSame(1, $repair->execute(['key' => self::KEY]));
        self::assertSame($corrupt, $this->db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id'));
        self::assertSame(1, $check->execute(['key' => 'test:unknown']));
    }

    /** @return iterable<string, array{int}> */
    public static function seeds(): iterable
    {
        yield 'seed 758' => [758];

        yield 'seed 773' => [773];
    }

    #[DataProvider('seeds')]
    public function testSeededOperationsKeepTheIndependentAdjacencyModel(int $seed): void
    {
        $trees = $this->trees();
        $random = new \Random\Randomizer(new \Random\Engine\Mt19937($seed));

        /** @var array<string, ?string> $parents */
        $parents = [];

        /** @var array<string, list<string>> $children */
        $children = ['' => []];

        for ($step = 1; $step <= 100; ++$step) {
            $ids = array_keys($parents);
            $operation = [] === $ids ? 0 : $random->getInt(0, 3);

            if (0 === $operation) {
                $id = $this->id($step);
                $choices = [null, ...$ids];
                $parent = $choices[$random->getInt(0, \count($choices) - 1)];
                $trees->insertChild(self::KEY, $id, $parent);
                $parents[$id] = $parent;
                $children[$parent ?? ''][] = $id;
                $children[$id] = [];
            } else {
                $id = $ids[$random->getInt(0, \count($ids) - 1)];
                $eligible = [null];

                foreach ($ids as $candidate) {
                    $cursor = $candidate;

                    while (null !== $cursor && $cursor !== $id) {
                        $cursor = $parents[$cursor];
                    }

                    if (null === $cursor) {
                        $eligible[] = $candidate;
                    }
                }
                $target = $eligible[$random->getInt(0, \count($eligible) - 1)];
                $old = $parents[$id] ?? '';

                if (1 === $operation) {
                    $trees->moveSubtree(self::KEY, $id, $target);
                    $children[$old] = array_values(array_diff($children[$old], [$id]));
                    $children[$target ?? ''][] = $id;
                    $parents[$id] = $target;
                } elseif (2 === $operation) {
                    $ordered = $random->shuffleArray($children[$old]);
                    $trees->reorder(self::KEY, $parents[$id], $ordered);
                    $children[$old] = $ordered;
                } else {
                    $promote = 1 === $random->getInt(0, 1);
                    $trees->delete(self::KEY, $id, $promote ? TreeChildPolicy::MoveUp : TreeChildPolicy::Reassign, $target);
                    $destination = $promote ? $old : ($target ?? '');

                    if ($destination === $old) {
                        $offset = array_search($id, $children[$old], true);
                        self::assertNotFalse($offset);
                        array_splice($children[$old], $offset, 1, $children[$id]);
                    } else {
                        $children[$old] = array_values(array_diff($children[$old], [$id]));
                        $children[$destination] = [...$children[$destination], ...$children[$id]];
                    }

                    foreach ($children[$id] as $child) {
                        $parents[$child] = '' === $destination ? null : $destination;
                    }
                    unset($parents[$id], $children[$id]);
                }
            }
            $this->assertModel($parents, $children, $seed, $step);
        }
    }

    /** @param array<string, ?string> $parents
     * @param array<string, list<string>> $children */
    private function assertModel(array $parents, array $children, int $seed, int $step): void
    {
        $rows = $this->db()->fetchAllAssociative('SELECT * FROM tree_node WHERE tree_key = ? ORDER BY lft', [self::KEY]);
        self::assertCount(\count($parents), $rows, 'Seed ' . $seed . ', step ' . $step);
        $endpoints = [];

        foreach ($rows as $row) {
            $id = (string) $row['id'];
            self::assertSame($parents[$id], $row['parent_id']);
            self::assertSame(array_search($id, $children[$parents[$id] ?? ''], true), (int) $row['sort_order']);
            self::assertLessThan((int) $row['rgt'], (int) $row['lft']);
            $endpoints[] = (int) $row['lft'];
            $endpoints[] = (int) $row['rgt'];
            $ancestors = [];
            $parent = $parents[$id];

            while (null !== $parent) {
                $ancestors[] = $parent;
                $parent = $parents[$parent];
            }
            self::assertSame(\count($ancestors), (int) $row['depth']);

            foreach ($rows as $other) {
                $contains = (int) $other['lft'] < (int) $row['lft'] && (int) $other['rgt'] > (int) $row['rgt'];
                self::assertSame(\in_array($other['id'], $ancestors, true), $contains);
            }
        }
        sort($endpoints);
        self::assertSame([] === $rows ? [] : range(1, 2 * \count($rows)), $endpoints);
        self::assertSame([], $this->trees()->check(self::KEY));
    }

    private function trees(): Trees
    {
        return self::getContainer()->get(Trees::class);
    }

    private function db(): Connection
    {
        return self::getContainer()->get(EntityManagerInterface::class)->getConnection();
    }

    private function id(int $number): string
    {
        return sprintf('00000000-0000-4000-8000-%012d', $number);
    }

    /** @param list<TreePosition> $positions
     * @return list<string> */
    private function ids(array $positions): array
    {
        return array_map(static fn (TreePosition $position): string => $position->id, $positions);
    }
}
