<?php

declare(strict_types=1);

/*
 * The other process of HiddenDeadlockTest: the application kernel on a database connection of its own, like a worker.
 * Inside a transaction of the port it opens a second level, and the database ends the whole transaction while that
 * level runs. Then the same services do two more pieces of work, as a worker does with its next message: one through
 * the port, one through `Connection::transactional` past it. Before each of them the entity manager is reset, as the
 * worker's reset of services does it; the connection stays the same object.
 *
 * Arguments: the folder of the signals; then how the transaction ends: `ended` (this process ends it itself, the way
 * MariaDB ends the victim of a deadlock; the same on every engine) or `deadlock` (a real one against the test, which
 * holds row B and then asks for row A).
 * Prints one line each: `first:` what the port threw, `counted:` the levels Doctrine still counts, `next:` and
 * `direct:` with `committed` or the failure of the following work.
 *
 * The way `queue` is a request that plans a mail: inside the transaction of the port it writes row A and then stores a
 * message in the queue, where it waits for the test, which holds the queue and then asks for row A. The transport rolls
 * the level of its insert back in a `catch`, so on MariaDB the deadlock is lost and only the failed rollback arrives. It
 * prints `contention:` beside the other lines: what a place that answers "busy, come back" is told when it asks.
 *
 * The way `worker` is the worker itself: `messenger:consume` takes a message whose handler loses its
 * transaction below a level opened past the port, and then, in the same process and on the same connection, a second
 * message whose handler writes a row. Prints `first:` and `second:` with the exit code of each run and `counted:`
 * after the first.
 */

use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Infrastructure\Persistence\Contention;
use App\Kernel;
use App\Tests\Support\DeadlockProbe;
use Doctrine\DBAL\Connection;
use Doctrine\Persistence\ManagerRegistry;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\NullOutput;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Transport\TransportInterface;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');

[, $signals, $way] = ($argv ?? []) + [null, '', ''];
// In debug mode, as the tests boot it: the container follows a changed configuration.
$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
$transaction = $container->get(Transaction::class);
$db = $container->get(Connection::class);
$managers = $container->get('doctrine');
assert($transaction instanceof Transaction && $db instanceof Connection && $managers instanceof ManagerRegistry);

if ('worker' === $way) {
    $queue = $container->get('messenger.transport.async');
    assert($queue instanceof TransportInterface);
    $worker = new Application($kernel);
    $worker->setAutoExit(false);
    $consume = static fn (): int => $worker->run(new ArrayInput(['command' => 'messenger:consume', 'receivers' => ['async'], '--limit' => '1', '--no-interaction' => true]), new NullOutput());

    $queue->send(new Envelope(new DeadlockProbe(DeadlockProbe::END)));
    echo 'first: ' . $consume() . "\n";
    echo 'counted: ' . $db->getTransactionNestingLevel() . "\n";
    // Sent after the first one failed: its retry waits, so this is the next message the worker takes.
    $queue->send(new Envelope(new DeadlockProbe('test-3082-worker')));
    echo 'second: ' . $consume() . "\n";

    exit(0);
}

$set = static fn (string $id): int|string => $db->update('rate_limit_states', ['state' => 'victim'], ['id' => $id]);
$add = static fn (string $id): int|string => $db->insert('rate_limit_states', ['id' => $id, 'state' => 'written', 'expires_at' => 2_000_000_000]);
$said = static fn (Throwable $failure): string => $failure::class . ': ' . substr((string) strtok($failure->getMessage(), "\n"), 0, 200);

$queued = static function () use ($transaction, $container, $set, $signals): void {
    $queue = $container->get('messenger.transport.async');
    assert($queue instanceof TransportInterface);

    $transaction->run(static function () use ($queue, $set, $signals): void {
        $set('test-3082-a');
        touch($signals . '/holding-a');
        // Waits for the test, which holds the queue and now asks for row A: the database ends one of the two.
        $queue->send(new Envelope(new DeadlockProbe('test-3082-queued')));
    });
};

try {
    'queue' === $way ? $queued() : $transaction->run(static function () use ($transaction, $db, $set, $signals, $way): void {
        $set('test-3082-a');
        touch($signals . '/holding-a');

        $transaction->run(static function () use ($db, $set, $way): void {
            if ('deadlock' === $way) {
                // Waits for the test, which holds this row and now asks for row A: the database ends one of the two.
                $set('test-3082-b');

                return;
            }
            $native = $db->getNativeConnection();
            assert($native instanceof PDO);
            // Past Doctrine, as the server does it: the transaction is gone with the savepoint of this level.
            $native->exec('ROLLBACK');

            throw new DomainException('the first error');
        });
    });
    echo "first: none\n";
} catch (Throwable $failure) {
    echo 'first: ' . $said($failure) . "\n";

    if ('queue' === $way) {
        echo 'contention: ' . (Contention::in($failure) ? 'yes' : 'no') . "\n";
    }
}
echo 'counted: ' . $db->getTransactionNestingLevel() . "\n";

$following = [
    'next'   => static fn (): mixed => $transaction->run(static fn (): int|string => $add('test-3082-next')),
    'direct' => static fn (): mixed => $db->transactional(static fn (): int|string => $add('test-3082-direct')),
];

foreach ($following as $name => $work) {
    $managers->resetManager();

    try {
        $work();
        echo $name . ": committed\n";
    } catch (Throwable $failure) {
        echo $name . ': ' . $said($failure) . "\n";
    }
}
