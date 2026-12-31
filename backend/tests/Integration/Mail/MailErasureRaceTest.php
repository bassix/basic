<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\DrainMailContentErasures;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailContentErasures;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\NameBlockedAddresses;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailContentErasure;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Infrastructure\Persistence\DoctrineForgetMailRecords;
use App\Core\Mail\Infrastructure\Persistence\FilesystemMailSnapshotStore;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Uid\Uuid;

/** A deletion and a sender can meet on either side of the shared file lease and database commit. */
#[Group('critical')]
final class MailErasureRaceTest extends KernelTestCase
{
    public function testACommittedJobSurvivesLostCallbackAndRemovedIntentMetadata(): void
    {
        [$intent, $bytes, $path] = $this->prepared(deterministicId: true);
        $snapshots = self::getContainer()->get(MailSnapshotStore::class);
        $jobs = self::getContainer()->get(MailContentErasures::class);
        $cleaner = self::getContainer()->get(DrainMailContentErasures::class);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
        self::assertInstanceOf(MailContentErasures::class, $jobs);
        self::assertInstanceOf(DrainMailContentErasures::class, $cleaner);

        try {
            self::assertSame('5', $intent->id[14], 'Normal notification intents use deterministic UUID v5.');
            $this->forgetWithoutImmediateDrain($intent);
            self::assertFileExists($path);
            self::assertSame($bytes, file_get_contents($path));
            self::assertNull($this->row($intent)['snapshot_sha256']);
            self::assertInstanceOf(MailContentErasure::class, $jobs->get($intent->id));
            $em = self::getContainer()->get(EntityManagerInterface::class);
            $connection = self::getContainer()->get(Connection::class);
            self::assertInstanceOf(EntityManagerInterface::class, $em);
            self::assertInstanceOf(Connection::class, $connection);
            $em->createQuery('DELETE FROM ' . MailIntent::class . ' i WHERE i.id = :id')->setParameter('id', $intent->id)->execute();
            self::assertFalse($connection->fetchOne('SELECT id FROM mail_intent WHERE id = ?', [$intent->id]));

            $kernel = self::$kernel ?? throw new \LogicException('Test kernel missing.');
            $command = new CommandTester(new Application($kernel)->find('app:mail:drain-erasures'));
            self::assertSame(0, $command->execute([]), 'Restore preflight drains committed jobs without the source or intent row.');
            self::assertStringContainsString('Mail content erasures completed: 1.', $command->getDisplay());
            self::assertFileDoesNotExist($path);
            self::assertFileDoesNotExist($path . '.json');
            self::assertNull($jobs->get($intent->id), 'The job is acknowledged only after both files are gone.');
            self::assertSame(0, $cleaner->drainPending(), 'A repeated recovery pass is idempotent.');
        } finally {
            $snapshots->delete($intent);
        }
    }

    public function testFailedErasureSyncKeepsJournalUntilAlreadyRemovedFilesAreDurablyAcknowledged(): void
    {
        [$intent, , $path] = $this->prepared();
        $container = self::getContainer();
        $jobs = $container->get(MailContentErasures::class);
        $cleaner = $container->get(DrainMailContentErasures::class);
        self::assertInstanceOf(MailContentErasures::class, $jobs);
        self::assertInstanceOf(DrainMailContentErasures::class, $cleaner);
        $this->forgetWithoutImmediateDrain($intent);
        $failingStore = new FilesystemMailSnapshotStore(\dirname($path, 3), static fn (mixed $stream): bool => false);

        try {
            new DrainMailContentErasures($jobs, $failingStore)->drainPending();
            self::fail('Unlink success alone must not acknowledge the erasure journal.');
        } catch (\RuntimeException $error) {
            self::assertSame('Mail content erasure is incomplete; pending jobs remain for retry.', $error->getMessage());
        }
        self::assertFileDoesNotExist($path);
        self::assertFileDoesNotExist($path . '.json');
        self::assertInstanceOf(MailContentErasure::class, $jobs->get($intent->id));
        self::assertSame(1, $cleaner->drainPending());
        self::assertNull($jobs->get($intent->id));
        self::assertSame(0, $cleaner->drainPending());
    }

    public function testAFileDeletionFailureLeavesAJobForTheNextRun(): void
    {
        [$intent, , $path] = $this->prepared();
        $snapshots = self::getContainer()->get(MailSnapshotStore::class);
        $jobs = self::getContainer()->get(MailContentErasures::class);
        $cleaner = self::getContainer()->get(DrainMailContentErasures::class);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
        self::assertInstanceOf(MailContentErasures::class, $jobs);
        self::assertInstanceOf(DrainMailContentErasures::class, $cleaner);
        $this->forgetWithoutImmediateDrain($intent);
        $failingStore = new readonly class($snapshots) implements MailSnapshotStore {
            public function __construct(private MailSnapshotStore $store)
            {
            }

            public function stage(MailIntent $intent, string $bytes, array $preview): array
            {
                return $this->store->stage($intent, $bytes, $preview);
            }

            public function read(MailIntent $intent): string
            {
                return $this->store->read($intent);
            }

            public function useForDelivery(MailIntent $intent, callable $deliver, ?MailArchive $archive = null): mixed
            {
                return $this->store->useForDelivery($intent, $deliver, $archive);
            }

            public function preview(MailIntent $intent): array
            {
                return $this->store->preview($intent);
            }

            public function delete(MailIntent $intent): void
            {
                $this->store->delete($intent);
            }

            public function deletePath(string $relativePath): void
            {
                throw new \RuntimeException('Simulated private volume failure.');
            }
        };

        try {
            try {
                new DrainMailContentErasures($jobs, $failingStore)->drainPending();
                self::fail('A file deletion failure must fail recovery.');
            } catch (\RuntimeException $error) {
                self::assertSame('Mail content erasure is incomplete; pending jobs remain for retry.', $error->getMessage());
            }
            self::assertFileExists($path);
            self::assertInstanceOf(MailContentErasure::class, $jobs->get($intent->id), 'Failed deletion cannot acknowledge the job.');

            self::assertSame(1, $cleaner->drainPending());
            self::assertFileDoesNotExist($path);
            self::assertNull($jobs->get($intent->id));
        } finally {
            $snapshots->delete($intent);
        }
    }

    public function testUnreadableSnapshotDirectoryCannotAcknowledgeErasure(): void
    {
        [$intent, , $path] = $this->prepared();
        $snapshots = self::getContainer()->get(MailSnapshotStore::class);
        $jobs = self::getContainer()->get(MailContentErasures::class);
        $cleaner = self::getContainer()->get(DrainMailContentErasures::class);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
        self::assertInstanceOf(MailContentErasures::class, $jobs);
        self::assertInstanceOf(DrainMailContentErasures::class, $cleaner);
        $this->forgetWithoutImmediateDrain($intent);
        $directory = \dirname($path);
        $mode = fileperms($directory) & 0777;
        self::assertTrue(chmod($directory, 0000));

        try {
            clearstatcache(true, $directory);

            if (false === @scandir($directory)) {
                try {
                    $cleaner->drainPending();
                    self::fail('An inaccessible directory cannot count as missing content.');
                } catch (\RuntimeException $error) {
                    self::assertSame('Mail content erasure is incomplete; pending jobs remain for retry.', $error->getMessage());
                }
                self::assertInstanceOf(MailContentErasure::class, $jobs->get($intent->id), 'Unreadable content cannot acknowledge the job.');
            }
        } finally {
            chmod($directory, $mode);
            clearstatcache(true, $directory);
        }

        try {
            self::assertFileExists($path);
            self::assertSame(1, $cleaner->drainPending());
            self::assertFileDoesNotExist($path);
            self::assertNull($jobs->get($intent->id));
        } finally {
            $snapshots->delete($intent);
        }
    }

    public function testACrashAfterFileDeletionButBeforeAcknowledgementRetriesIdempotently(): void
    {
        [$intent, , $path] = $this->prepared();
        $snapshots = self::getContainer()->get(MailSnapshotStore::class);
        $jobs = self::getContainer()->get(MailContentErasures::class);
        $cleaner = self::getContainer()->get(DrainMailContentErasures::class);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
        self::assertInstanceOf(MailContentErasures::class, $jobs);
        self::assertInstanceOf(DrainMailContentErasures::class, $cleaner);
        $this->forgetWithoutImmediateDrain($intent);
        $crashingAck = new readonly class($jobs) implements MailContentErasures {
            public function __construct(private MailContentErasures $jobs)
            {
            }

            public function enqueue(MailIntent $intent): void
            {
                $this->jobs->enqueue($intent);
            }

            public function get(string $id): ?MailContentErasure
            {
                return $this->jobs->get($id);
            }

            public function pending(int $limit): array
            {
                return $this->jobs->pending($limit);
            }

            public function acknowledge(string $id): void
            {
                throw new \RuntimeException('Simulated crash before erasure acknowledgement.');
            }
        };

        try {
            try {
                new DrainMailContentErasures($crashingAck, $snapshots)->drainPending();
                self::fail('A failed acknowledgement must leave the durable job.');
            } catch (\RuntimeException $error) {
                self::assertSame('Mail content erasure is incomplete; pending jobs remain for retry.', $error->getMessage());
            }
            self::assertFileDoesNotExist($path);
            self::assertFileDoesNotExist($path . '.json');
            self::assertInstanceOf(MailContentErasure::class, $jobs->get($intent->id));

            self::assertSame(1, $cleaner->drainPending(), 'Retry treats the already absent files as deleted and acknowledges the job.');
            self::assertNull($jobs->get($intent->id));
        } finally {
            $snapshots->delete($intent);
        }
    }

    public function testADeletionBetweenRenderingAndStageCannotLeaveAnOrphanOrSend(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container, fields: ['name' => 'Ada', 'email' => 'ada@example.invalid', 'subject' => 'Hello', 'message' => 'Hello there'], occasion: 'contact-operator');
        $snapshots = $container->get(MailSnapshotStore::class);
        $forget = $container->get(ForgetMailRecords::class);
        $transaction = $container->get(Transaction::class);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
        self::assertInstanceOf(ForgetMailRecords::class, $forget);
        self::assertInstanceOf(Transaction::class, $transaction);
        $racingStore = new class($snapshots, $forget, $transaction) implements MailSnapshotStore {
            public bool $erased = false;

            public function __construct(private readonly MailSnapshotStore $store, private readonly ForgetMailRecords $forget, private readonly Transaction $transaction)
            {
            }

            public function stage(MailIntent $intent, string $bytes, array $preview): array
            {
                $this->erased = true;
                $this->transaction->runWriting(fn () => $this->forget->forget($intent->occasion, [$intent->recordId]));

                return $this->store->stage($intent, $bytes, $preview);
            }

            public function read(MailIntent $intent): string
            {
                return $this->store->read($intent);
            }

            public function useForDelivery(MailIntent $intent, callable $deliver, ?MailArchive $archive = null): mixed
            {
                return $this->store->useForDelivery($intent, $deliver, $archive);
            }

            public function preview(MailIntent $intent): array
            {
                return $this->store->preview($intent);
            }

            public function delete(MailIntent $intent): void
            {
                $this->store->delete($intent);
            }

            public function deletePath(string $relativePath): void
            {
                $this->store->deletePath($relativePath);
            }
        };
        $server = new RecordingTransport();

        MailWorker::handler($container, $server, snapshotsOverride: $racingStore)($message);

        $intent = MailWorker::intent($container, $message);
        $path = $container->getParameter('app.mail_dir') . '/' . $intent->createdAt->format('Y/m/') . $intent->id . '.eml';
        self::assertTrue($racingStore->erased);
        self::assertSame(MailIntentStatus::Cancelled, $intent->status());
        self::assertCount(0, $server->accepted);
        self::assertFileDoesNotExist($path);
        self::assertFileDoesNotExist($path . '.json');
    }

    public function testAStageBeforeCommitIsErasedAndAStaleStageAfterCommitIsRefused(): void
    {
        [$intent, $bytes, $path] = $this->prepared();
        $snapshots = self::getContainer()->get(MailSnapshotStore::class);
        $forget = self::getContainer()->get(ForgetMailRecords::class);
        $transaction = self::getContainer()->get(Transaction::class);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
        self::assertInstanceOf(ForgetMailRecords::class, $forget);
        self::assertInstanceOf(Transaction::class, $transaction);

        try {
            self::assertFileExists($path);
            $transaction->runWriting(static fn () => $forget->forget($intent->occasion, [$intent->recordId]));
            self::assertFileDoesNotExist($path, 'The successful commit erases a file staged before it.');
            self::assertFileDoesNotExist($path . '.json');
            $row = $this->row($intent);
            self::assertSame('cancelled', $row['status']);
            self::assertStringStartsWith('anonymized:', (string) $row['address']);
            self::assertNull($row['snapshot_sha256']);

            try {
                $snapshots->stage($intent, $bytes, $this->preview());
                self::fail('A stale worker must not recreate the erased MIME.');
            } catch (\RuntimeException $error) {
                self::assertSame('The mail snapshot can no longer be staged.', $error->getMessage());
            }
            self::assertFileDoesNotExist($path);
            self::assertFileDoesNotExist($path . '.json');
        } finally {
            $snapshots->delete($intent);
        }
    }

    public function testRollbackPreservesTheOriginalPreparedBytesAndDatabaseEvidence(): void
    {
        [$intent, $bytes, $path] = $this->prepared();
        $snapshots = self::getContainer()->get(MailSnapshotStore::class);
        $forget = self::getContainer()->get(ForgetMailRecords::class);
        $transaction = self::getContainer()->get(Transaction::class);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
        self::assertInstanceOf(ForgetMailRecords::class, $forget);
        self::assertInstanceOf(Transaction::class, $transaction);

        try {
            try {
                $transaction->runWriting(static function () use ($forget, $intent): never {
                    $forget->forget($intent->occasion, [$intent->recordId]);

                    throw new \RuntimeException('Abort the source deletion.');
                });
            } catch (\RuntimeException $error) {
                self::assertSame('Abort the source deletion.', $error->getMessage());
            }

            self::assertFileExists($path);
            self::assertFileExists($path . '.json');
            self::assertSame($bytes, $snapshots->read($intent));
            $row = $this->row($intent);
            self::assertSame('sending', $row['status']);
            self::assertSame($intent->address, $row['address']);
            self::assertSame(hash('sha256', $bytes), $row['snapshot_sha256']);
        } finally {
            $snapshots->delete($intent);
        }
    }

    public function testDeliveryRefusesAStaleOwnerWhileOriginalFilesStillExist(): void
    {
        [$intent, $bytes, $path] = $this->prepared();
        $connection = self::getContainer()->get(Connection::class);
        $snapshots = self::getContainer()->get(MailSnapshotStore::class);
        self::assertInstanceOf(Connection::class, $connection);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
        $connection->update('mail_intent', ['claimed_by' => 'replacement-worker'], ['id' => $intent->id]);
        $called = false;

        try {
            $snapshots->useForDelivery($intent, static function (string $bytes) use (&$called): void {
                $called = true;
            });
            self::fail('A stale owner must not deliver an otherwise intact snapshot.');
        } catch (\RuntimeException $error) {
            self::assertSame('The SMTP claim is no longer owned.', $error->getMessage());
        } finally {
            self::assertFalse($called);
            self::assertSame($bytes, file_get_contents($path));
            $snapshots->delete($intent);
        }
    }

    public function testDeliveryRefusesAnEnclosingDatabaseTransactionBeforeTakingTheFileLease(): void
    {
        [$intent, , $path] = $this->prepared();
        $connection = self::getContainer()->get(Connection::class);
        $snapshots = self::getContainer()->get(MailSnapshotStore::class);
        self::assertInstanceOf(Connection::class, $connection);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
        $connection->beginTransaction();

        try {
            $snapshots->useForDelivery($intent, static function (string $bytes): never {
                self::fail('A network effect must not run inside a database transaction.');
            });
        } catch (\LogicException $error) {
            self::assertSame('Mail delivery cannot hold a database transaction while waiting for the file lease.', $error->getMessage());
        } finally {
            $connection->rollBack();
            self::assertFileExists($path);
            $snapshots->delete($intent);
        }
    }

    public function testForgettingOutsideAManagedTransactionChangesNothing(): void
    {
        [$intent, $bytes, $path] = $this->prepared();
        $snapshots = self::getContainer()->get(MailSnapshotStore::class);
        $forget = self::getContainer()->get(ForgetMailRecords::class);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
        self::assertInstanceOf(ForgetMailRecords::class, $forget);

        try {
            try {
                $forget->forget($intent->occasion, [$intent->recordId]);
                self::fail('Mail erasure must require a managed transaction.');
            } catch (\LogicException $error) {
                self::assertSame('An after-commit callback requires a managed transaction.', $error->getMessage());
            }
        } finally {
            self::assertFileExists($path);
            self::assertSame($bytes, $snapshots->read($intent));
            self::assertSame('sending', $this->row($intent)['status']);
            $snapshots->delete($intent);
        }
    }

    /** @return array{MailIntent, string, string} */
    private function prepared(bool $deterministicId = false): array
    {
        $container = self::getContainer();
        $intents = $container->get(MailIntents::class);
        $snapshots = $container->get(MailSnapshotStore::class);
        $clock = $container->get(Clock::class);
        self::assertInstanceOf(MailIntents::class, $intents);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
        self::assertInstanceOf(Clock::class, $clock);
        $at = $clock->now();
        $recordId = Uuid::v7()->toRfc4122();
        $intent = $deterministicId
            ? MailIntent::queue('contact-reply', $recordId, 'visitor', 'visitor@example.invalid', [], $at)
            : MailIntent::queueWithId(Uuid::v7()->toRfc4122(), 'contact-reply', $recordId, 'visitor', 'visitor@example.invalid', [], $at, null, null);
        $id = $intent->id;
        $intent->claim('erasure-worker', $at, 600);
        $intents->add($intent);
        $bytes = 'Message-ID: <' . $id . "@basic.invalid>\r\nX-Basic-Intent: " . $id . "\r\n\r\nOriginal customer content\r\n";
        $staged = $snapshots->stage($intent, $bytes, $this->preview());
        $intent->prepare($staged['path'], hash('sha256', $staged['bytes']), $staged['sidecarSha256'], \strlen($staged['bytes']), '<' . $id . '@basic.invalid>', 'Original');
        self::assertTrue($intents->writeIfOwner($intent, 'erasure-worker', $at));
        $path = $container->getParameter('app.mail_dir') . '/' . $staged['path'];

        return [$intent, $bytes, $path];
    }

    private function forgetWithoutImmediateDrain(MailIntent $intent): void
    {
        $container = self::getContainer();
        $real = $container->get(Transaction::class);
        $em = $container->get(EntityManagerInterface::class);
        $jobs = $container->get(MailContentErasures::class);
        $cleaner = $container->get(DrainMailContentErasures::class);
        self::assertInstanceOf(Transaction::class, $real);
        self::assertInstanceOf(EntityManagerInterface::class, $em);
        self::assertInstanceOf(MailContentErasures::class, $jobs);
        self::assertInstanceOf(DrainMailContentErasures::class, $cleaner);
        $lostCallback = new readonly class($real) implements Transaction {
            public function __construct(private Transaction $real)
            {
            }

            public function run(callable $work): mixed
            {
                return $this->real->run($work);
            }

            public function runWriting(callable $work): mixed
            {
                return $this->real->runWriting($work);
            }

            public function afterCommit(callable $callback): void
            {
                // The real transaction commits; a simulated process death discards only its in-memory cleanup call.
                $this->real->afterCommit(static function (): void {
                });
            }
        };
        $forget = new DoctrineForgetMailRecords($em, $jobs, $cleaner, $lostCallback, self::getContainer()->get('app.mail.suppression_keys'), self::getContainer()->get(NameBlockedAddresses::class));
        $lostCallback->runWriting(static fn () => $forget->forget($intent->occasion, [$intent->recordId]));
    }

    /** @return array{subject:string,html:string,text:string} */
    private function preview(): array
    {
        return ['subject' => 'Original', 'html' => '<p>Original customer content</p>', 'text' => 'Original customer content'];
    }

    /** @return array<string,mixed> */
    private function row(MailIntent $intent): array
    {
        $connection = self::getContainer()->get(Connection::class);
        self::assertInstanceOf(Connection::class, $connection);
        $row = $connection->fetchAssociative('SELECT status, address, snapshot_sha256 FROM mail_intent WHERE id = ?', [$intent->id]);
        self::assertIsArray($row);

        return $row;
    }
}
