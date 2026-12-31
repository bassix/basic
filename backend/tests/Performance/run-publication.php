<?php

declare(strict_types=1);

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Tools\DsnParser;
use Symfony\Component\Process\Process;

$backend = dirname(__DIR__, 2);

require $backend . '/vendor/autoload.php';

$selectedEngine = getenv('DB');
$engine = is_string($selectedEngine) && '' !== $selectedEngine ? $selectedEngine : 'sqlite';

if (!in_array($engine, ['sqlite', 'mariadb', 'postgres'], true)) {
    throw new InvalidArgumentException('Select sqlite, mariadb or postgres for the controlled publication run.');
}

$admin = null;
$params = [];
$secrets = [];

if ('sqlite' !== $engine) {
    // This dedicated private test-server URL is never inferred from the application's DATABASE_URL.
    try {
        $url = getenv('PUBLICATION_PERFORMANCE_DATABASE_URL');

        if (!is_string($url) || '' === $url) {
            throw new RuntimeException('A dedicated private test-server URL is required.');
        }
        $params = new DsnParser(['mysql' => 'pdo_mysql', 'postgresql' => 'pdo_pgsql'])->parse($url);
        $expectedDriver = 'mariadb' === $engine ? 'pdo_mysql' : 'pdo_pgsql';

        if (($params['driver'] ?? null) !== $expectedDriver || (isset($params['driverClass']) || isset($params['wrapperClass'])) || array_key_exists('url', $params)) {
            throw new RuntimeException('The private test-server driver does not match the selected engine.');
        }
        $admin = DriverManager::getConnection($params);

        foreach ([$url, $params['password'] ?? null, is_string($params['password'] ?? null) ? rawurlencode($params['password']) : null] as $secret) {
            if (is_string($secret) && '' !== $secret) {
                $secrets[] = $secret;
            }
        }
    } catch (Throwable $error) {
        fwrite(STDERR, 'Private performance connection configuration failed: ' . $error::class . "\n");

        exit(1);
    }
}

/** @param list<string> $secrets */
function publicationOutput(string $output, array $secrets): string
{
    return str_replace($secrets, '[redacted]', $output);
}

/** @param list<string> $command
 * @param array<string,string|false> $environment
 *
 * @return array{exit:int,stdout:string,stderr:string} */
function publicationProcess(array $command, string $backend, array $environment, ?string $input = null): array
{
    $process = new Process($command, $backend, $environment, timeout: null);
    $process->setInput($input);
    $exit = $process->run();

    return ['exit' => $exit, 'stdout' => $process->getOutput(), 'stderr' => $process->getErrorOutput()];
}

$report = ['engine' => $engine, 'runsRequired' => 3, 'budgetsMs' => ['page' => 100, 'group' => 150, 'listing' => 150, 'topic' => 150, 'navigationPerRoot' => 50, 'navigationBothRoots' => 100], 'warmRuns' => 20, 'runs' => []];
$failed = false;

for ($run = 1; $run <= 3; ++$run) {
    $name = 'basic_n3_perf_' . bin2hex(random_bytes(8));
    $created = false;
    $file = $backend . '/var/' . $name . '.sqlite';
    $record = ['run' => $run, 'generatedDatabase' => $name, 'passed' => false, 'cleaned' => false];

    try {
        if ($admin instanceof Connection) {
            $admin->executeStatement('CREATE DATABASE ' . $admin->getDatabasePlatform()->quoteSingleIdentifier($name));
            $created = true;
            $parts = parse_url((string) getenv('PUBLICATION_PERFORMANCE_DATABASE_URL'));

            if (!is_array($parts) || !isset($parts['scheme'], $parts['host'])) {
                throw new RuntimeException('Invalid private performance URL.');
            }
            $authority = isset($parts['user']) ? $parts['user'] . (isset($parts['pass']) ? ':' . $parts['pass'] : '') . '@' : '';
            $targetUrl = $parts['scheme'] . '://' . $authority . $parts['host'] . (isset($parts['port']) ? ':' . $parts['port'] : '') . '/' . $name . (isset($parts['query']) ? '?' . $parts['query'] : '');
        } else {
            $handle = fopen($file, 'x');

            if (false === $handle) {
                throw new RuntimeException('Could not exclusively create the generated SQLite database.');
            }
            $created = true;
            fclose($handle);

            if (!chmod($file, 0600)) {
                throw new RuntimeException('Could not protect the generated SQLite database.');
            }
            $targetUrl = 'sqlite:///' . $file;
        }
        $resolved = new DsnParser(['mysql' => 'pdo_mysql', 'postgresql' => 'pdo_pgsql', 'sqlite' => 'pdo_sqlite'])->parse($targetUrl);
        $driver = ['sqlite' => 'pdo_sqlite', 'mariadb' => 'pdo_mysql', 'postgres' => 'pdo_pgsql'][$engine];
        $destinationMatches = 'sqlite' === $engine ? (is_string($resolved['path'] ?? null) && realpath($resolved['path']) === realpath($file)) : ($resolved['dbname'] ?? null) === $name;

        if (($resolved['driver'] ?? null) !== $driver || !$destinationMatches || isset($resolved['driverClass']) || isset($resolved['wrapperClass']) || array_key_exists('url', $resolved) || isset($resolved['memory'])) {
            throw new RuntimeException('The resolved child connection does not target this generated database.');
        }
        $environment = ['DB' => $engine, 'DATABASE_URL' => $targetUrl, 'PUBLICATION_PERFORMANCE_DATABASE_URL' => false, 'APP_ENV' => 'test', 'APP_DEBUG' => '1', 'TEST_TOKEN' => (string) random_int(100000000, 999999999), 'TEST_REQUIRE_SERVER_DATABASE' => 'sqlite' === $engine ? '0' : '1'];
        $prepared = publicationProcess([PHP_BINARY, 'tests/Performance/publication-fixture.php', 'prepare', $name], $backend, $environment);
        $record['prepare'] = $prepared;

        if (0 !== $prepared['exit']) {
            throw new RuntimeException('Generated database migration/committed fixture preparation failed.');
        }
        $descriptor = json_decode($prepared['stdout'], true, flags: JSON_THROW_ON_ERROR);
        $record['fixture'] = $descriptor;
        $record['test'] = publicationProcess([PHP_BINARY, 'vendor/bin/phpunit', '--colors=never', 'tests/Performance/Content/PublicationReadTimingTest.php'], $backend, $environment, $prepared['stdout']);
        $record['plans'] = publicationProcess([PHP_BINARY, 'tests/Performance/publication-fixture.php', 'plans', $name], $backend, $environment, $prepared['stdout']);
        $record['passed'] = 0 === $record['test']['exit'] && 0 === $record['plans']['exit'];
    } catch (Throwable $error) {
        $record['error'] = publicationOutput($error::class . ': ' . $error->getMessage(), $secrets);
    } finally {
        // Only this loop's exclusively-created, generated identifier can reach deletion. Never reset the source database.
        if ($created && 1 === preg_match('/^basic_n3_perf_[a-f0-9]{16}$/D', $name)) {
            try {
                if ($admin instanceof Connection) {
                    $admin->executeStatement('DROP DATABASE ' . $admin->getDatabasePlatform()->quoteSingleIdentifier($name));
                } elseif (!unlink($file)) {
                    throw new RuntimeException('Could not remove the generated SQLite database.');
                }
                $record['cleaned'] = true;
            } catch (Throwable $error) {
                $record['cleanupError'] = publicationOutput($error::class . ': ' . $error->getMessage(), $secrets);
            }
        }
    }
    $failed = $failed || !$record['passed'] || !$record['cleaned'];
    $report['runs'][] = $record;
}

$report['allPassed'] = !$failed;
array_walk_recursive($report, static function (mixed &$value) use ($secrets): void {
    if (is_string($value)) {
        $value = publicationOutput($value, $secrets);
    }
});
echo json_encode($report, JSON_PRETTY_PRINT|JSON_THROW_ON_ERROR) . "\n";

exit($failed ? 1 : 0);
