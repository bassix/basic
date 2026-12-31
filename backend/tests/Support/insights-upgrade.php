<?php

declare(strict_types=1);

use App\Kernel;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use DoctrineMigrations\Core\Version20261223180000;
use Psr\Log\NullLogger;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

$kernel = new Kernel('test', true);
$kernel->boot();
$factory = $kernel->getContainer()->get('test.service_container')->get('doctrine.migrations.dependency_factory');
assert($factory instanceof DependencyFactory);
$db = $factory->getConnection();
$class = $factory->getMigrationRepository()->getMigration(new Version(Version20261223180000::class))->getMigration()::class;
$migration = new $class($db, new NullLogger());
$mode = $argv[1] ?? '';

if (!in_array($mode, ['interrupt', 'retry'], true) || 1 !== (int) $db->fetchOne('SELECT COUNT(*) FROM insights_daily')
    || 3 !== (int) $db->fetchOne('SELECT hits FROM insights_daily WHERE day = ? AND metric = ? AND bucket = ?', ['2031-03-01', 'page', '/en/profile/name%40example.invalid'])) {
    throw new RuntimeException('Expected the isolated statistics fixture.');
}

// Follow the released migration's transaction mode without changing the installed version.
if ($migration->isTransactional()) {
    $db->beginTransaction();
}
$migration->up($db->createSchemaManager()->introspectSchema());

foreach ($migration->getSql() as $query) {
    $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());

    if ('interrupt' === $mode && str_starts_with($query->getStatement(), 'UPDATE insights_daily')) {
        fwrite(STDOUT, 'added');
        posix_kill(posix_getpid(), SIGKILL);
    }
}

if ($migration->isTransactional()) {
    $db->commit();
}
