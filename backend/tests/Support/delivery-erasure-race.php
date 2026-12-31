<?php

declare(strict_types=1);

use App\Core\Contact\Application\ContactRequests;
use App\Core\Mail\Application\ArchiveMailIntent;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailArchives;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Application\SentMailbox;
use App\Core\Mail\Application\SentMailboxFolders;
use App\Core\Mail\Application\SentMailboxResult;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Messenger\ArchiveMailIntentHandler;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\MailConfiguration;
use App\Kernel;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use Doctrine\DBAL\Connection;
use Psr\Log\LoggerInterface;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\Messenger\MessageBusInterface;

require \dirname(__DIR__, 2) . '/vendor/autoload.php';
new Dotenv()->bootEnv(\dirname(__DIR__, 2) . '/.env');
$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
[$action, $protocol, $order, $contactId, $replyId, $intentId, $directory] = array_slice($argv ?? [], 1);
$clock = $container->get(Clock::class);
$intents = $container->get(MailIntents::class);
$store = $container->get(MailSnapshotStore::class);
$connection = $container->get(Connection::class);
assert($clock instanceof Clock && $intents instanceof MailIntents && $store instanceof MailSnapshotStore && $connection instanceof Connection);
$endpoint = ['host' => 'synthetic.invalid', 'port' => 993, 'encryption' => 'tls', 'username' => 'synthetic', 'password' => null];
$account = MailAccount::create('Synthetic', 'Synthetic', $endpoint, $endpoint, $clock->now(), 'test');
$account->updatePolicy(1, 'allowed', 'imap', 'Sent', false, [], $clock->now(), 'test');
$account->markVerified('imap');

try {
    if ('prepare' === $action) {
        $at = $clock->now()->modify('-1200 seconds');
        $intent = MailIntent::queueWithId($intentId, 'contact-reply', $replyId, 'visitor', 'synthetic@example.invalid', ['sender' => ['from' => 'sender@example.invalid', 'copyMode' => 'imap', 'imapVerified' => true, 'sentFolder' => 'Sent', 'imapAccountId' => $account->id, 'imapAccountVersion' => 1, 'imapFingerprint' => $account->imapFingerprint()]], $at, null, null);
        $intent->claim('fixture', $at, 60);
        $intents->add($intent);
        $bytes = 'Message-ID: <' . $intentId . "@basic.invalid>\r\nX-Basic-Intent: " . $intentId . "\r\n\r\nprivate-race-canary-1006\r\n";
        $staged = $store->stage($intent, $bytes, ['subject' => 'Synthetic', 'html' => '<p>Synthetic</p>', 'text' => 'Synthetic']);
        $intent->prepare($staged['path'], hash('sha256', $bytes), $staged['sidecarSha256'], \strlen($bytes), '<' . $intentId . '@basic.invalid>', 'Synthetic');
        $intents->writeIfOwner($intent, 'fixture', $at);

        if ('imap' === $protocol) {
            $archive = MailArchive::forAccepted($intent, $clock->now());
            $intent->accept($clock->now());
            $intents->acceptWithArchive($intent, $archive, 'fixture', $at);
        }
        echo json_encode(['path' => $staged['path'], 'sha256' => hash('sha256', $bytes)], JSON_THROW_ON_ERROR);
    } elseif ('delete' === $action) {
        $requests = $container->get(ContactRequests::class);
        assert($requests instanceof ContactRequests);
        touch($directory . '/deleting');
        $requests->remove($requests->get($contactId) ?? throw new RuntimeException('Synthetic contact missing.'));
        touch($directory . '/deleted');
    } else {
        $barrier = static function () use ($directory, $connection): void {
            if ($connection->isTransactionActive()) {
                throw new RuntimeException('Network admission must not hold a database transaction.');
            }
            touch($directory . '/ready');
            $until = microtime(true) + 15;

            while (!is_file($directory . '/release')) {
                if (microtime(true) > $until) {
                    throw new RuntimeException('Synthetic delivery barrier timed out.');
                }
                usleep(10000);
            }
        };
        $store = new readonly class($store, $barrier, $order, $protocol) implements MailSnapshotStore {
            public function __construct(private MailSnapshotStore $inner, private Closure $barrier, private string $order, private string $protocol)
            {
            }
            public function stage(MailIntent $intent, string $bytes, array $preview): array
            {
                return $this->inner->stage($intent, $bytes, $preview);
            }
            public function read(MailIntent $intent): string
            {
                $bytes = $this->inner->read($intent);

                if ('smtp' === $this->protocol && 'erasure-first' === $this->order) {
                    ($this->barrier)(); // Pause with actual cached MIME after the SMTP claim.
                }

                return $bytes;
            }
            public function useForDelivery(MailIntent $intent, callable $deliver, ?MailArchive $archive = null): mixed
            {
                return $this->inner->useForDelivery($intent, $deliver, $archive);
            }
            public function preview(MailIntent $intent): array
            {
                return $this->inner->preview($intent);
            }
            public function delete(MailIntent $intent): void
            {
                $this->inner->delete($intent);
            }
            public function deletePath(string $relativePath): void
            {
                $this->inner->deletePath($relativePath);
            }
        };
        $effect = static function (string $bytes) use ($directory, $order, $barrier): void {
            if ('erasure-first' !== $order) {
                $barrier(); // Real transport entry, after the persisted budget and before acceptance/APPEND.
            }

            if (is_file($directory . '/deleted')) {
                touch($directory . '/effect-after-erasure');
            }
            file_put_contents($directory . '/effect', hash('sha256', $bytes));

            if ('network-failure' === $order) {
                throw new Symfony\Component\Mailer\Exception\TransportException('Synthetic bounded network timeout.');
            }
        };

        if ('smtp' === $protocol) {
            $transport = new RecordingTransport(onSend: static fn (Symfony\Component\Mime\RawMessage $message) => $effect($message->toString()));

            try {
                MailWorker::handler($container, $transport, snapshotsOverride: $store)(new SendMailIntent($intentId));
            } catch (RuntimeException $error) {
                if ('erasure-first' !== $order || !is_file($directory . '/deleted')) {
                    throw $error;
                }
            }
        } else {
            $accounts = new readonly class($account) implements MailAccounts {
                public function __construct(private MailAccount $account)
                {
                }
                public function current(): MailAccount
                {
                    return $this->account;
                }
                public function save(MailAccount $account): void
                {
                    throw new LogicException('No account writes in a delivery.');
                }
                public function rotate(MailAccount $account): void
                {
                    throw new LogicException('No account writes in a delivery.');
                }
            };
            $mailbox = new readonly class($effect) implements SentMailbox {
                public function __construct(private Closure $effect)
                {
                }
                public function search(MailAccount $account, string $folder, string $messageId): SentMailboxResult
                {
                    return new SentMailboxResult('absent');
                }
                public function append(MailAccount $account, string $folder, string $bytes, DateTimeImmutable $date): SentMailboxResult
                {
                    ($this->effect)($bytes);

                    return new SentMailboxResult('found', 123, 456);
                }
                public function verify(MailAccount $account): SentMailboxFolders
                {
                    throw new LogicException('No verification in filing.');
                }
            };
            $archives = $container->get(MailArchives::class);
            assert($archives instanceof MailArchives);
            $archives = new readonly class($archives, $barrier, $order) implements MailArchives {
                public function __construct(private MailArchives $inner, private Closure $barrier, private string $order)
                {
                }
                public function get(string $id): ?MailArchive
                {
                    return $this->inner->get($id);
                }
                public function claim(string $id, string $worker, DateTimeImmutable $now, int $timeout): ?MailArchive
                {
                    return $this->inner->claim($id, $worker, $now, $timeout);
                }
                public function writeIfOwner(MailArchive $archive, string $worker, DateTimeImmutable $claimedAt): bool
                {
                    $written = $this->inner->writeIfOwner($archive, $worker, $claimedAt);

                    if ($written && 'erasure-first' === $this->order && 'storing' === $archive->status() && $archive->appendAttempts() > 0) {
                        ($this->barrier)(); // The old and corrected handlers both pause after the committed budget.
                    }

                    return $written;
                }
                public function retry(MailArchive $archive): bool
                {
                    return $this->inner->retry($archive);
                }
                public function backlog(): int
                {
                    return $this->inner->backlog();
                }
            };
            $handler = new ArchiveMailIntentHandler($archives, $intents, $accounts, $store, $mailbox, $container->get(MessageBusInterface::class), $clock, $container->get(MailConfiguration::class), $container->get(LoggerInterface::class));
            $handler(new ArchiveMailIntent($intentId));
        }
    }
} catch (Throwable $error) {
    fwrite(STDERR, $error::class . ': ' . $error->getMessage());

    exit(1);
}
