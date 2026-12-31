<?php

declare(strict_types=1);

use App\Core\Contact\Application\ContactActivities;
use App\Core\Contact\Application\ContactAttachments;
use App\Core\Contact\Application\ContactDeletionLedger;
use App\Core\Contact\Application\ContactInbox;
use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactStatusRefused;
use App\Core\Contact\Application\ContactSubmissionContent;
use App\Core\Contact\Application\ReleaseContactRequest;
use App\Core\Contact\Application\UnknownContactRequest;
use App\Core\Contact\Infrastructure\Persistence\ContactMutationLock;
use App\Core\Contact\Infrastructure\Persistence\DoctrineContactRequests;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Transaction;
use App\Kernel;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\Lock\Key;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\PersistingStoreInterface;
use Symfony\Component\Lock\Store\DoctrineDbalStore;

require \dirname(__DIR__, 2) . '/vendor/autoload.php';
new Dotenv()->bootEnv(\dirname(__DIR__, 2) . '/.env');
$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
[$action, $id, $ready, $release] = array_slice($argv ?? [], 1);
$wait = static function () use ($ready, $release): void {
    touch($ready);
    $until = microtime(true) + 20;

    while (!is_file($release)) {
        if (microtime(true) > $until) {
            throw new RuntimeException('Synthetic purge barrier timed out.');
        }
        usleep(10_000);
    }
};

try {
    if (\in_array($action, ['release', 'delete', 'restore'], true)) {
        touch($ready);

        if ('release' === $action) {
            $handler = $container->get(ReleaseContactRequest::class);

            if (!$handler instanceof ReleaseContactRequest) {
                throw new LogicException('Missing release handler.');
            }
            $handler($id);
            echo 'released';
        } else {
            $inbox = $container->get(ContactInbox::class);
            $actor = Symfony\Component\Uid\Uuid::v7()->toRfc4122();
            $inbox->trash($id, $actor);

            if ('delete' === $action) {
                $inbox->delete($id, $actor);
                echo 'deleted';
            } else {
                $inbox->restore($id, $actor);
                echo 'restored';
            }
        }
    } else {
        $transaction = $container->get(Transaction::class);
        $locks = $container->get('app.limiter_lock_factory');

        if (!$transaction instanceof Transaction || !$locks instanceof LockFactory) {
            throw new LogicException('Missing transaction or lock factory.');
        }

        $snapshot = 'purge-before-lock-snapshot' === $action && !$container->get(Connection::class)->getDatabasePlatform() instanceof SQLitePlatform;

        if (str_starts_with($action, 'purge-before-lock')) {
            $store = new class(new DoctrineDbalStore($container->get(Connection::class)), $wait) implements PersistingStoreInterface {
                private bool $paused = false;

                public function __construct(private readonly PersistingStoreInterface $inner, private readonly Closure $wait)
                {
                }

                public function save(Key $key): void
                {
                    if (!$this->paused && QueueBacklog::ADMISSION_LOCK === (string) $key) {
                        $this->paused = true;
                        ($this->wait)();
                    }
                    $this->inner->save($key);
                }

                public function delete(Key $key): void
                {
                    $this->inner->delete($key);
                }
                public function exists(Key $key): bool
                {
                    return $this->inner->exists($key);
                }
                public function putOffExpiration(Key $key, float $ttl): void
                {
                    $this->inner->putOffExpiration($key, $ttl);
                }
            };
            $locks = new LockFactory($store);
        } else {
            $transaction = new readonly class($transaction, $wait) implements Transaction {
                public function __construct(private Transaction $inner, private Closure $wait)
                {
                }

                public function run(callable $work): mixed
                {
                    return $this->inner->run($work);
                }
                public function runWriting(callable $work): mixed
                {
                    ($this->wait)(); // The real admission lock is already held.

                    return $this->inner->runWriting($work);
                }
                public function afterCommit(callable $callback): void
                {
                    $this->inner->afterCommit($callback);
                }
            };
        }
        $requests = new DoctrineContactRequests($container->get(EntityManagerInterface::class), $container->get(Clock::class), $container->get(ContactReplies::class), $container->get(ContactActivities::class), $container->get(ContactDeletionLedger::class), $transaction, $locks, $container->get(ContactMutationLock::class), $container->get(ContactAttachments::class), $container->get(ContactSubmissionContent::class));
        $purge = static fn (): int => $requests->trashSpamBefore(new DateTimeImmutable('2031-03-03 00:00:00+00:00'));
        // Preserve the existing server read-snapshot race under a real owning managed outer transaction.
        $moved = $snapshot ? $transaction->run($purge) : $purge();
        echo $moved;
    }
} catch (ContactStatusRefused|UnknownContactRequest) {
    echo 'refused';
} catch (Throwable $error) {
    fwrite(STDERR, $error::class . ': ' . $error->getMessage());

    exit(1);
}
