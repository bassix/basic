<?php

declare(strict_types=1);

use App\Tests\Support\WorkerDatabase;

require_once __DIR__ . '/../backend/tests/Support/WorkerDatabase.php';

// Creates one empty database per ParaTest worker on the server of a test run (#1955, docs/ci.md "Backend test tiers").
// Usage: DB=mariadb|postgres DATABASE_URL=… php bin/backend-test-databases.php <workers> [--print]
// The databases are named after the one in DATABASE_URL, which must end in "_test": basic_test gives basic_test_1, basic_test_2 and so
// on (tests/Support/WorkerDatabase.php selects them). A database of that name from an earlier run is replaced. Everything runs with
// the account of DATABASE_URL, which must be allowed to create and drop databases of these names. The script gives no rights and changes
// no setting: the server may serve others. ci.yml does both for the throwaway servers it starts itself.
// --print shows server, account and statements and connects to nothing. The password is never printed.

/** @return array{engine: string, scheme: string, host: string, port: int, user: string, password: string, database: string} */
function testServer(string $engine, string $url): array
{
    $scheme = ['mariadb' => 'mysql', 'postgres' => 'postgresql'][$engine] ?? '';

    if (1 !== preg_match(WorkerDatabase::SERVER_ADDRESS, $url, $part) || $scheme !== $part['scheme'] || '' !== $part['worker']) {
        throw new InvalidArgumentException('DB and DATABASE_URL must name a MariaDB or PostgreSQL server with host, port, account and password, a database that ends in "_test" and no options but serverVersion and charset; write 127.0.0.1 for localhost');
    }

    return ['engine' => $engine, 'scheme' => $scheme, 'host' => $part['host'], 'port' => (int) $part['port'], 'user' => $part['user'], 'password' => rawurldecode($part['password']), 'database' => $part['database']];
}

/**
 * @param array{engine: string, database: string} $server
 *
 * @return list<string>
 */
function workerStatements(array $server, int $workers): array
{
    $mariadb = 'mariadb' === $server['engine'];
    $statements = [];
    // PostgreSQL cuts a longer name off without an error, so two workers, or a worker and an unrelated database, would meet in one name.
    // The number of the last worker makes the longest name; the names are ASCII, so bytes are characters.
    $limit = $mariadb ? 64 : 63;
    $longest = "{$server['database']}_$workers";

    if (strlen($longest) > $limit) {
        throw new InvalidArgumentException(sprintf('the database name "%s" is %d long, %s allows %d; shorten the database of DATABASE_URL', $longest, strlen($longest), $mariadb ? 'MariaDB' : 'PostgreSQL', $limit));
    }

    for ($worker = 1; $worker <= $workers; ++$worker) {
        $name = $mariadb ? "`{$server['database']}_$worker`" : "\"{$server['database']}_$worker\"";
        $statements[] = "DROP DATABASE IF EXISTS $name";
        $statements[] = "CREATE DATABASE $name";
    }

    return $statements;
}

$workers = $argv[1] ?? '';
$options = array_slice($argv, 2);

// a mistyped option must not turn a dry run into a real one
if (1 !== preg_match('/^[1-9][0-9]?$/D', $workers) || !in_array($options, [[], ['--print']], true)) {
    fwrite(STDERR, "Usage: DB=mariadb|postgres DATABASE_URL=… php bin/backend-test-databases.php <workers> [--print]\n");

    exit(64);
}

try {
    $server = testServer((string) getenv('DB'), (string) getenv('DATABASE_URL'));
    $statements = workerStatements($server, (int) $workers);

    $driver = 'mariadb' === $server['engine'] ? 'mysql' : 'pgsql';
    $dsn = "$driver:host={$server['host']};port={$server['port']};dbname={$server['database']}";

    if ([] !== $options) {
        echo "-- $dsn as {$server['user']}\n", implode("\n", $statements), "\n";

        exit(0);
    }
    $connection = new PDO($dsn, $server['user'], $server['password'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);

    foreach ($statements as $statement) {
        $connection->exec($statement);
    }
    printf("backend-test: %d %s databases for the parallel workers\n", (int) $workers, $server['engine']);
} catch (Throwable $error) {
    fwrite(STDERR, 'backend-test: the databases of the parallel workers cannot be created: ' . $error->getMessage() . "\n");

    exit(1);
}
