<?php

declare(strict_types=1);

namespace App\Tests\Integration\Insights;

use App\Core\Insights\Infrastructure\Persistence\StoredPersonPaths;
use App\Core\Shared\Infrastructure\Persistence\StreamingMigration;
use Doctrine\DBAL\Configuration;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Logging\Middleware;
use Doctrine\DBAL\ParameterType;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Events;
use Doctrine\Migrations\Metadata\MigrationPlan;
use Doctrine\Migrations\MigratorConfiguration;
use Doctrine\Migrations\Version\Version;
use DoctrineMigrations\Core\Version20261223180000;
use DoctrineMigrations\Core\Version20261228215932;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\AbstractLogger;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** The migration that takes e-mail addresses and telephone numbers out of the stored paths (issue 2654). */
#[Group('critical')]
final class StoredPersonPathsTest extends KernelTestCase
{
    public function testStoredPersonsAreMergedIntoTheMaskedPathOfTheirDay(): void
    {
        $kept = [
            ['2031-03-01', 'page', '/de/b%C3%BCro', 5],
            ['2031-03-01', 'page', 'other', 7],
            ['2031-03-01', 'referrer', 'search.example', 2],
            ['2031-03-01', 'views', 'all', 21],
        ];

        // 200 characters with the last segment, 203 once `%40` is masked: the column holds 200
        $long = str_repeat('x', 80) . '/' . str_repeat('y', 80);

        foreach ([
            ...$kept,
            ['2031-03-01', 'page', '/en/profile/:token', 2],
            ['2031-03-01', 'page', '/en/profile/name%40example.invalid', 3],
            ['2031-03-01', 'page', '/en/profile/other%2540example.invalid', 4],
            ['2031-03-01', 'notfound', '/en/call/0211-7654321', 6],
            ['2031-03-02', 'page', '/en/profile/name%40example.invalid', 8],
            ['2031-03-02', 'page', '/en/0211-7654321%2541', 1],
            ['2031-03-02', 'page', '/en/%40/' . $long . '/' . str_repeat('g-', 15), 5],
            ['2031-03-02', 'page', '/en/' . $long . '/' . str_repeat('g-', 15), 7],
            ['2031-03-02', 'page', '/en/' . $long . '/' . str_repeat('g-', 15) . '/%40', 2],
        ] as $row) {
            $this->connection()->insert('insights_daily', array_combine(['day', 'metric', 'bucket', 'hits'], $row), ['hits' => ParameterType::INTEGER]);
        }

        self::assertSame(21, $this->migrate(), 'Three statements for each of the seven rows with a person.');
        $expected = [
            ...$kept,
            ['2031-03-01', 'page', '/en/profile/:token', 9],
            ['2031-03-01', 'notfound', '/en/call/:token', 6],
            ['2031-03-02', 'page', '/en/profile/:token', 8],
            ['2031-03-02', 'page', '/en/:token', 1],
            ['2031-03-02', 'page', '/en/:token/' . $long . '/:token', 5],
            ['2031-03-02', 'page', '/en/' . $long . '/' . str_repeat('g-', 15), 7],
            ['2031-03-02', 'page', '/en/' . $long . '/:token', 2],
        ];
        sort($expected);
        self::assertSame($expected, $this->rows());

        self::assertSame(0, $this->migrate(), 'A second run finds nothing.');
        self::assertSame($expected, $this->rows());
    }

    public function testNewsletterCleanupMergesOnlyWithinDayAndMetric(): void
    {
        $route = '/en/newsletter/preferences';
        $link = $route . '/' . str_repeat('ab', 16) . '.abcdefab.' . str_repeat('cd', 16);

        foreach ([
            ['2031-03-01', 'page', $route, 1],
            ['2031-03-01', 'page', $route . '/:token', 2],
            ['2031-03-01', 'page', $link, 3],
            ['2031-03-01', 'notfound', $link, 4],
            ['2031-03-02', 'page', $link, 5],
        ] as $row) {
            $this->connection()->insert('insights_daily', array_combine(['day', 'metric', 'bucket', 'hits'], $row), ['hits' => ParameterType::INTEGER]);
        }

        $this->migrate(Version20261228215932::class);
        self::assertSame([
            ['2031-03-01', 'notfound', $route, 4],
            ['2031-03-01', 'page', $route, 6],
            ['2031-03-02', 'page', $route, 5],
        ], $this->rows());
        self::assertSame(0, $this->migrate(Version20261228215932::class));
    }

    public function testLargeDayIsStreamedOnlyOnRealRuns(): void
    {
        $route = '/en/newsletter/preferences';

        for ($i = 0; $i < 2001; ++$i) {
            $this->connection()->insert('insights_daily', ['day' => '2031-03-01', 'metric' => 'page', 'bucket' => $route . '/' . hash('sha256', (string) $i), 'hits' => 1], ['hits' => ParameterType::INTEGER]);
        }
        $logger = self::createMock(LoggerInterface::class);
        $logger->expects(self::once())->method('notice')->with('Dry run: 6003 planned statements for insights_daily.');
        self::assertSame(0, $this->migrate(Version20261228215932::class, true, $logger));
        self::assertCount(2001, $this->rows());
        self::assertSame(6003, $this->migrate(Version20261228215932::class));
        self::assertSame([['2031-03-01', 'page', $route, 2001]], $this->rows());
        self::assertSame(0, $this->migrate(Version20261228215932::class, down: true));
        self::assertSame([['2031-03-01', 'page', $route, 2001]], $this->rows());
        self::assertSame(0, $this->migrate(Version20261228215932::class));
    }

    public function testSqliteSeeksWithinALargeDay(): void
    {
        $logger = new class() extends AbstractLogger {
            public int $pageReads = 0;

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                if (StoredPersonPaths::PAGE === ($context['sql'] ?? null)) {
                    ++$this->pageReads;
                }
            }
        };
        $config = new Configuration();
        $config->setMiddlewares([new Middleware($logger)]);
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true], $config);
        $db->executeStatement('CREATE TABLE insights_daily (day TEXT, metric TEXT, bucket TEXT, hits INTEGER, PRIMARY KEY (day, metric, bucket))');
        $db->executeStatement("WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < 20000) INSERT INTO insights_daily SELECT '2031-03-01', 'page', '/en/newsletter/preferences/' || i, 1 FROM n");
        self::assertStringContainsString('day >= ?', StoredPersonPaths::PAGE);
        $plan = $db->fetchAssociative('EXPLAIN QUERY PLAN ' . StoredPersonPaths::PAGE, ['page', '2031-03-01', 'page', '/en', '2031-03-01']);
        self::assertIsArray($plan);
        self::assertStringContainsString('(day,metric,bucket)>(?,?,?)', (string) $plan['detail']);
        self::assertSame(60000, $this->migrate(Version20261228215932::class, db: $db));
        self::assertSame(102, $logger->pageReads, '100 batches of 200 rows and one empty read for each of the two metrics.');
        self::assertSame([['bucket' => '/en/newsletter/preferences', 'hits' => 20000]], $db->fetchAllAssociative('SELECT bucket, hits FROM insights_daily'));
    }

    public function testInterruptedUpgradeRepeatsWithoutDoublingHits(): void
    {
        $db = $this->connection();
        $db->insert('insights_daily', ['day' => '2031-03-01', 'metric' => 'page', 'bucket' => '/en/profile/name%40example.invalid', 'hits' => 3]);
        $before = $this->rows();
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $version = new Version(Version20261223180000::class);
        $class = $factory->getMigrationRepository()->getMigration($version)->getMigration()::class;
        $logger = new class() extends AbstractLogger {
            public function log($level, string|\Stringable $message, array $context = []): void
            {
                if (str_starts_with($context['query'] ?? '', 'DELETE FROM insights_daily')) {
                    throw new \RuntimeException('Interrupted after adding the hits.');
                }
            }
        };
        // Use the real executor for the transaction boundary, without writing the installed version.
        $executor = new \Doctrine\Migrations\Version\DbalExecutor(
            self::createStub(\Doctrine\Migrations\Metadata\Storage\MetadataStorage::class),
            $factory->getEventDispatcher(),
            $db,
            $factory->getSchemaDiffProvider(),
            $logger,
            new \Doctrine\Migrations\InlineParameterFormatter($db),
            $factory->getStopwatch(),
        );

        try {
            $executor->execute(new MigrationPlan($version, new $class($db, $logger), 'up'), new MigratorConfiguration());
            self::fail('The interruption was not reached.');
        } catch (\RuntimeException $error) {
            self::assertSame('Interrupted after adding the hits.', $error->getMessage());
        }
        self::assertSame($before, $this->rows());
        self::assertSame(3, $this->migrate());
        self::assertSame([['2031-03-01', 'page', '/en/profile/:token', 3]], $this->rows());
    }

    public function testPreviewBeforeTheStatisticsTableExists(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $logger = self::createMock(LoggerInterface::class);
        self::assertSame(0, $this->migrate(Version20261223180000::class, true, db: $db));
        $logger->expects(self::once())->method('notice')->with('Dry run: cannot preview changes to insights_daily until the table exists.');
        self::assertSame(0, $this->migrate(Version20261228215932::class, true, $logger, $db));
    }

    private function migrate(string $version = Version20261223180000::class, bool $dryRun = false, ?LoggerInterface $logger = null, ?Connection $db = null, bool $down = false): int
    {
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version($version))->getMigration()::class;
        $db ??= $this->connection();
        $migration = new $class($db, $logger ?? new NullLogger());

        if ($migration instanceof Version20261223180000) {
            $migration->up($db->createSchemaManager()->introspectSchema());

            if ($dryRun) {
                return \count($migration->getSql());
            }

            foreach ($migration->getSql() as $query) {
                $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
            }

            return \count($migration->getSql());
        }
        self::assertInstanceOf(StreamingMigration::class, $migration);
        $direction = $down ? 'down' : 'up';
        $factory->getEventDispatcher()->dispatchVersionEvent(Events::onMigrationsVersionExecuting, new MigrationPlan(new Version($version), $migration, $direction), new MigratorConfiguration()->setDryRun($dryRun));
        $execute = $down ? $migration->down(...) : $migration->up(...);
        $db->transactional(static fn (Connection $db) => $execute($db->createSchemaManager()->introspectSchema()));

        self::assertSame([], $migration->getSql());

        return $migration->executedStatements();
    }

    /** @return list<array{string, string, string, int}> in the order of PHP, because the engines sort the paths differently */
    private function rows(): array
    {
        $rows = array_map(static fn (array $row): array => [(string) $row['day'], (string) $row['metric'], (string) $row['bucket'], (int) $row['hits']], $this->connection()->fetchAllAssociative('SELECT day, metric, bucket, hits FROM insights_daily'));
        sort($rows);

        return $rows;
    }

    private function connection(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }
}
