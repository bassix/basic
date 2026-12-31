<?php

declare(strict_types=1);

use App\Tests\Support\NativeLockStore;
use App\Tests\Support\WorkerDatabase;
use App\Tests\Support\WorkerStorage;
use Symfony\Component\Dotenv\Dotenv;

require __DIR__ . '/../vendor/autoload.php';

new Dotenv()->bootEnv(__DIR__ . '/../.env');

if (filter_var($_SERVER['APP_DEBUG'], \FILTER_VALIDATE_BOOL)) {
    umask(0000);
}

// `composer test:compat` checks the application against a server database: SQLite must not satisfy it.
if ('1' === ($_SERVER['TEST_REQUIRE_SERVER_DATABASE'] ?? getenv('TEST_REQUIRE_SERVER_DATABASE')) && 'sqlite' === ($_SERVER['DB'] ?? 'sqlite')) {
    fwrite(\STDERR, "tests/bootstrap.php: test:compat needs DB=mariadb or DB=postgres and a DATABASE_URL, SQLite is refused.\n");

    exit(1);
}

// ParaTest starts every worker with its own TEST_TOKEN, and every worker gets its own database: a file on SQLite, a database that
// bin/backend-test-databases.php has created on MariaDB and PostgreSQL (#1955). The workers' child processes (the concurrency tests
// start PHP processes) inherit the changed variable.
$token = $_SERVER['TEST_TOKEN'] ?? getenv('TEST_TOKEN');
$worker = WorkerDatabase::worker(getenv('PARATEST'), $token);

if ('' !== $worker && \is_string($_SERVER['DATABASE_URL'] ?? null)) {
    $engine = $_SERVER['DB'] ?? 'sqlite';
    $_SERVER['DATABASE_URL'] = $_ENV['DATABASE_URL'] = WorkerDatabase::url(\is_string($engine) ? $engine : 'sqlite', $_SERVER['DATABASE_URL'], $worker);
    putenv('DATABASE_URL=' . $_SERVER['DATABASE_URL']);
}

// Files are shared like a database: each worker has its own media, mail, ledger and cache folders (config/pins/test.yaml
// reads the suffix, tests/Support/WorkerStorage.php for tests without a container).
$suffix = WorkerStorage::suffix($worker);

if ('' !== $suffix) {
    $_SERVER['TEST_WORKER_SUFFIX'] = $_ENV['TEST_WORKER_SUFFIX'] = $suffix;
    putenv('TEST_WORKER_SUFFIX=' . $suffix);
}

// Bare flock shares the system temporary directory across checkouts. Keep explicit stores and the empty
// DSN (database fallback) unchanged. Child processes must use the same directory as their parent.
$lockDsn = $_SERVER['LOCK_DSN'] ?? getenv('LOCK_DSN');

// ParaTest runs this bootstrap before it assigns worker tokens. Only rebase the directory we
// generated in that parent, never a caller's explicit store or an existing worker directory.
if ('flock' === $lockDsn || ('1' === getenv('TEST_NATIVE_FLOCK') && NativeLockStore::dsn(false) === $lockDsn)) {
    $_SERVER['TEST_NATIVE_FLOCK'] = $_ENV['TEST_NATIVE_FLOCK'] = '1';
    putenv('TEST_NATIVE_FLOCK=1');
    $_SERVER['LOCK_DSN'] = $_ENV['LOCK_DSN'] = NativeLockStore::dsn($token);
    putenv('LOCK_DSN=' . $_SERVER['LOCK_DSN']);

    // Symfony Process also inherits Dotenv's list of reloadable variables. The child must treat
    // our directory as an external override or bootEnv() replaces it with bare flock again.
    $loaded = explode(',', $_SERVER['SYMFONY_DOTENV_VARS'] ?? '');
    $_SERVER['SYMFONY_DOTENV_VARS'] = $_ENV['SYMFONY_DOTENV_VARS'] = implode(',', array_diff($loaded, ['LOCK_DSN']));
}

// Run the selected engine's real migrations once, before DAMA starts per-test transactions, then create the Messenger
// table the same way bin/db-migrate.sh does (auto_setup is off).
$kernel = new App\Kernel('test', true);
$application = new Symfony\Bundle\FrameworkBundle\Console\Application($kernel);
$application->setAutoExit(false);

foreach ([
    ['command' => 'doctrine:migrations:migrate', '--no-interaction' => true, '--allow-no-migration' => true],
    ['command' => 'messenger:setup-transports', '--no-interaction' => true],
] as $command) {
    $output = new Symfony\Component\Console\Output\BufferedOutput();
    $status = $application->run(new Symfony\Component\Console\Input\ArrayInput($command), $output);

    if (0 !== $status) {
        $kernel->shutdown();

        throw new RuntimeException('Test schema setup failed (' . $command['command'] . '): ' . $output->fetch());
    }
}
$kernel->shutdown();
