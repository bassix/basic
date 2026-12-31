<?php

declare(strict_types=1);

use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Application\ContactTeam;
use App\Core\Contact\Application\UnknownContactRequest;
use App\Core\Contact\Infrastructure\Persistence\ContactMutationLock;
use App\Core\Shared\Application\Transaction;
use App\Kernel;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\Uid\Uuid;

require \dirname(__DIR__, 2) . '/vendor/autoload.php';
new Dotenv()->bootEnv(\dirname(__DIR__, 2) . '/.env');
$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
[$action, $id, $ready, $release] = array_slice($argv ?? [], 1);
$requests = $container->get(ContactRequests::class);
$team = $container->get(ContactTeam::class);
$transaction = $container->get(Transaction::class);
$parent = $container->get(ContactMutationLock::class);
assert($requests instanceof ContactRequests && $team instanceof ContactTeam && $transaction instanceof Transaction && $parent instanceof ContactMutationLock);
$wait = static function () use ($ready, $release): void {
    touch($ready);
    $until = microtime(true) + 20;

    while (!is_file($release)) {
        if (microtime(true) > $until) {
            throw new RuntimeException('The synthetic race barrier timed out.');
        }
        usleep(10_000);
    }
};

try {
    if ('hold-delete' === $action) {
        $transaction->runWriting(static function () use ($parent, $id, $requests, $wait): void {
            if (!$parent->acquire($id)) {
                throw new UnknownContactRequest();
            }
            $wait();
            $requests->remove($requests->get($id) ?? throw new UnknownContactRequest());
        });
        echo 'deleted';
    } elseif ('hold-note' === $action) {
        $transaction->runWriting(static function () use ($team, $id, $wait): void {
            $team->note($id, Uuid::v7()->toRfc4122(), 'Synthetic private race note', Uuid::v7()->toRfc4122());
            $wait();
        });
        echo 'noted';
    } else {
        touch($ready);

        if ('note' === $action) {
            $team->note($id, Uuid::v7()->toRfc4122(), 'Synthetic private race note', Uuid::v7()->toRfc4122());
            echo 'noted';
        } else {
            $requests->remove($requests->get($id) ?? throw new UnknownContactRequest());
            echo 'deleted';
        }
    }
} catch (UnknownContactRequest) {
    echo 'missing';
} catch (Throwable $error) {
    fwrite(STDERR, $error::class . ': ' . $error->getMessage());

    exit(1);
}
