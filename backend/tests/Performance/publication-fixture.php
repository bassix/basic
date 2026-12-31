<?php

declare(strict_types=1);

use App\Core\Content\Application\PageStructure;
use App\Core\Content\Presentation\Api\PageController;
use App\Tests\Support\ContentQueryCounter;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\PublicationVolume;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Symfony\Component\HttpFoundation\Request;

$backend = dirname(__DIR__, 2);

require $backend . '/vendor/autoload.php';

// Validate the fully resolved URL BEFORE any migration/bootstrap can touch a database.
try {
    $name = $_SERVER['argv'][2] ?? '';
    $engine = getenv('DB');
    $url = getenv('DATABASE_URL');

    if (!is_string($name) || 1 !== preg_match('/^basic_n3_perf_[a-f0-9]{16}$/D', $name) || !is_string($url) || !in_array($engine, ['sqlite', 'mariadb', 'postgres'], true)) {
        throw new RuntimeException('Missing generated performance destination.');
    }
    $resolved = new Doctrine\DBAL\Tools\DsnParser(['mysql' => 'pdo_mysql', 'postgresql' => 'pdo_pgsql', 'sqlite' => 'pdo_sqlite'])->parse($url);
    $driver = ['sqlite' => 'pdo_sqlite', 'mariadb' => 'pdo_mysql', 'postgres' => 'pdo_pgsql'][$engine];
    $destinationMatches = 'sqlite' === $engine ? (is_string($resolved['path'] ?? null) && realpath($resolved['path']) === realpath($backend . '/var/' . $name . '.sqlite')) : ($resolved['dbname'] ?? null) === $name;

    if (($resolved['driver'] ?? null) !== $driver || !$destinationMatches || isset($resolved['driverClass']) || isset($resolved['wrapperClass']) || array_key_exists('url', $resolved) || isset($resolved['memory'])) {
        throw new RuntimeException('The resolved destination is not the generated performance database.');
    }
} catch (Throwable $error) {
    fwrite(STDERR, 'Generated performance destination rejected: ' . $error::class . "\n");

    exit(1);
}

require __DIR__ . '/../bootstrap.php';

$kernel = new ContentV4Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
$db = $container->get(Connection::class);
$database = PublicationVolume::databaseIdentity($db);

if ('sqlite' === $engine ? realpath($database) !== realpath($backend . '/var/' . $name . '.sqlite') : $database !== $name) {
    throw new RuntimeException('Only a generated publication performance database is accepted.');
}

try {
    $phase = $_SERVER['argv'][1] ?? '';

    if ('prepare' === $phase) {
        PublicationVolume::requireDisposableDatabase($db, generated: true);
        // No PHPUnit/DAMA transaction exists in this process: statistics are prepared only AFTER the fixture commit.
        $fixture = $db->transactional(static fn (Connection $connection): array => PublicationVolume::load($connection, preparePostgresStatistics: false));
        $tables = ['content', 'content_block', 'content_block_text', 'content_snapshot', 'content_language_state', 'tree_key', 'tree_node', 'navigation_entry', 'page', 'page_translation', 'page_path', 'page_content', 'page_snapshot', 'page_language_state', 'page_public_content', 'page_category', 'page_tag', 'blog_term', 'blog_term_translation', 'blog_term_alias'];
        $names = array_map($db->getDatabasePlatform()->quoteSingleIdentifier(...), $tables);

        if ($db->isTransactionActive()) {
            throw new RuntimeException('The fixture must be committed before preparing statistics.');
        }
        $statements = $db->getDatabasePlatform() instanceof SQLitePlatform ? array_map(static fn (string $table): string => 'ANALYZE ' . $table, $names) : [($db->getDatabasePlatform() instanceof AbstractMySQLPlatform ? 'ANALYZE TABLE ' : 'ANALYZE ') . implode(',', $names)];

        if ($db->getDatabasePlatform() instanceof AbstractMySQLPlatform) {
            foreach ($db->fetchAllAssociative($statements[0]) as $status) {
                if ('error' === $status['Msg_type']) {
                    throw new RuntimeException('Committed fixture statistics failed.');
                }
            }
        } else {
            foreach ($statements as $statement) {
                $db->executeStatement($statement);
            }
        }
        echo json_encode(['database' => $database, 'fixture' => $fixture, 'platform' => $db->getDatabasePlatform()::class, 'committed' => true, 'statistics' => $statements], JSON_THROW_ON_ERROR) . "\n";
    } elseif ('plans' === $phase) {
        $input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
        $counter = $kernel->queryCounter();
        $controller = $container->get(PageController::class);
        $reads = ['page' => $input['fixture']['path'], 'group' => 'performance-group', 'listing' => 'performance-listing', 'topic' => 'performance-listing/tag/volume-topic', 'nav:main' => null, 'nav:footer' => null];
        $plans = [];

        foreach ($reads as $name => $path) {
            $counter->beginCapture();

            if (is_string($path)) {
                $response = $controller(Request::create('/api/pages/en/' . $path), 'en', $path);

                if (200 !== $response->getStatusCode()) {
                    throw new RuntimeException('The committed fixture public read was unavailable.');
                }
            } else {
                $container->get(PageStructure::class)->navigation($name);
            }
            $statements = $counter->endCapture();

            foreach ($statements as $query) {
                $planSql = ContentQueryCounter::planSql($db, $query['sql']);
                $times = [];
                $rowCount = 0;

                for ($execution = 0; $execution < 7; ++$execution) {
                    $start = hrtime(true);
                    $rows = $db->fetchAllAssociative($query['sql'], array_values($query['params']), array_values($query['types']));
                    $times[] = (hrtime(true) - $start) / 1_000_000;
                    $rowCount = count($rows);
                }
                sort($times);
                $measurement = ['ms' => round($times[3], 3), 'rows' => $rowCount];
                $plans[$name][] = ['sql' => $query['sql'], ...$measurement, 'plan' => $db->fetchAllAssociative($planSql, array_values($query['params']), array_values($query['types']))];
            }
        }
        echo json_encode(['database' => $database, 'platform' => $db->getDatabasePlatform()::class, 'reads' => $plans], JSON_THROW_ON_ERROR) . "\n";
    } else {
        throw new InvalidArgumentException('Unknown publication fixture stage.');
    }
} finally {
    $kernel->shutdown();
}
