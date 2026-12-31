<?php

declare(strict_types=1);

use App\Core\Contact\Application\ContactRequests;
use App\Core\Shared\Application\Transaction;
use App\Kernel;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\TransactionIsolationLevel;
use Symfony\Component\Dotenv\Dotenv;

require \dirname(__DIR__, 2) . '/vendor/autoload.php';
new Dotenv()->bootEnv(\dirname(__DIR__, 2) . '/.env');
$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
[$id, $ready, $release] = array_slice($argv ?? [], 1);
$requests = $container->get(ContactRequests::class);
$transaction = $container->get(Transaction::class);
$connection = $container->get(Connection::class);
assert($requests instanceof ContactRequests && $transaction instanceof Transaction && $connection instanceof Connection);
$sqlite = $connection->getDatabasePlatform() instanceof SQLitePlatform;
$wait = static function () use ($ready, $release): void {
    touch($ready);
    $until = microtime(true) + 20;

    while (!is_file($release)) {
        if (microtime(true) > $until) {
            throw new RuntimeException('Synthetic current-state barrier timed out.');
        }
        usleep(10_000);
    }
};
// Seed an old ORM identity on every engine; SQLite must wait before obtaining its writer lease.
$requests->get($id);

if ($sqlite) {
    $wait();
} elseif ($connection->getDatabasePlatform() instanceof AbstractMySQLPlatform) {
    $connection->setTransactionIsolation(TransactionIsolationLevel::REPEATABLE_READ);
}
$transaction->runWriting(static function () use ($requests, $id, $sqlite, $wait): void {
    if (!$sqlite) {
        $requests->get($id); // Establish MariaDB’s default repeatable-read snapshot; PostgreSQL keeps its configured statement snapshot.
        $wait();
    }
    echo $requests->getForMutation($id)?->status()->value;
});
