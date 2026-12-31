<?php

declare(strict_types=1);

use App\Core\Contact\Application\ContactActivities;
use App\Core\Contact\Application\ContactAttachments;
use App\Core\Contact\Application\ContactDeletionLedger;
use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Application\ContactSubmissionContent;
use App\Core\Contact\Infrastructure\Persistence\ContactMutationLock;
use App\Core\Contact\Infrastructure\Persistence\DoctrineContactRequests;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailResendDispatcher;
use App\Core\Mail\Application\MailResendReference;
use App\Core\Mail\Application\MailResendSource;
use App\Core\Mail\Application\MailSourceVersionConflict;
use App\Core\Mail\Application\ResendMail;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\Transaction;
use App\Kernel;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\Lock\LockFactory;

require \dirname(__DIR__, 2) . '/vendor/autoload.php';
new Dotenv()->bootEnv(\dirname(__DIR__, 2) . '/.env');
$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
[$action, $contactId, $intentId, $ready, $release] = array_slice($argv ?? [], 1);
$transaction = $container->get(Transaction::class);
$locks = $container->get('app.limiter_lock_factory');
assert($transaction instanceof Transaction && $locks instanceof LockFactory);
$wait = static function () use ($ready, $release): void {
    touch($ready);
    $until = microtime(true) + 20;

    while (!is_file($release)) {
        if (microtime(true) > $until) {
            throw new RuntimeException('The synthetic resend barrier timed out.');
        }
        usleep(10_000);
    }
};

try {
    if ('hold-delete' === $action) {
        $paused = new readonly class($transaction, $wait) implements Transaction {
            public function __construct(private Transaction $inner, private Closure $wait)
            {
            }

            public function run(callable $work): mixed
            {
                return $this->inner->run($work);
            }

            public function runWriting(callable $work): mixed
            {
                ($this->wait)(); // DoctrineContactRequests has acquired the actual admission lock by this point.

                return $this->inner->runWriting($work);
            }

            public function afterCommit(callable $callback): void
            {
                $this->inner->afterCommit($callback);
            }
        };
        $requests = new DoctrineContactRequests($container->get(EntityManagerInterface::class), $container->get(Clock::class), $container->get(ContactReplies::class), $container->get(ContactActivities::class), $container->get(ContactDeletionLedger::class), $paused, $locks, $container->get(ContactMutationLock::class), $container->get(ContactAttachments::class), $container->get(ContactSubmissionContent::class));
        $requests->remove($requests->get($contactId) ?? throw new RuntimeException('Synthetic source missing.'));
        echo 'deleted';
    } elseif ('delete' === $action) {
        $requests = $container->get(ContactRequests::class);
        assert($requests instanceof ContactRequests);
        touch($ready);
        $requests->remove($requests->get($contactId) ?? throw new RuntimeException('Synthetic source missing.'));
        echo 'deleted';
    } else {
        $source = $container->get(MailResendSource::class);
        assert($source instanceof MailResendSource);

        // Deliberately retain pre-lock ORM instances: admission must revalidate the live source after deletion.
        $original = $container->get(MailIntents::class)->get($intentId);
        assert($original instanceof App\Core\Mail\Domain\MailIntent);
        $expectedVersion = $source->sourceVersion(MailResendReference::fromIntent($original));

        if ('hold-resend' === $action) {
            $source = new readonly class($source, $wait) implements MailResendSource {
                public function __construct(private MailResendSource $inner, private Closure $wait)
                {
                }

                public function sourceVersion(MailResendReference $original): ?int
                {
                    return $this->inner->sourceVersion($original);
                }

                public function requestFor(MailResendReference $original, int $expectedSourceVersion): ?NotificationRequest
                {
                    $request = $this->inner->requestFor($original, $expectedSourceVersion);
                    ($this->wait)(); // Pause after real source construction, before real dispatcher enqueue.

                    return $request;
                }
            };
        } else {
            touch($ready);
        }
        $resend = new ResendMail($container->get(MailIntents::class), $source, $container->get(MailResendDispatcher::class), $transaction, $locks);
        echo $resend->send($intentId, (int) $expectedVersion);
    }
} catch (MailSourceVersionConflict) {
    echo 'refused';
} catch (Throwable $error) {
    fwrite(STDERR, $error::class . ': ' . $error->getMessage());

    exit(1);
}
