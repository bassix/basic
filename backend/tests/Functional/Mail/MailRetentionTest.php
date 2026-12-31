<?php

declare(strict_types=1);

namespace App\Tests\Functional\Mail;

use App\Core\Mail\Application\DrainMailContentErasures;
use App\Core\Mail\Application\MailContentErasures;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Scheduler\RetainMailRecords;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class MailRetentionTest extends KernelTestCase
{
    public function testNinetyDayRetentionErasesSnapshotStagedBeforeDatabasePrepare(): void
    {
        self::bootKernel();
        $id = Uuid::v7()->toRfc4122();
        $intent = MailIntent::queueWithId($id, 'contact-reply', Uuid::v7()->toRfc4122(), 'visitor', 'visitor@example.invalid', [], self::getContainer()->get(Clock::class)->now()->modify('-100 days'), null, null);
        $intent->claim('retention-test', $intent->createdAt, 600);
        self::getContainer()->get(MailIntents::class)->add($intent);
        $bytes = 'Message-ID: <' . $id . "@basic.invalid>\r\nX-Basic-Intent: " . $id . "\r\n\r\nOriginal";
        $snapshot = self::getContainer()->get(MailSnapshotStore::class)->stage($intent, $bytes, ['subject' => 'Original', 'html' => '<p>Original</p>', 'text' => 'Original']);
        $path = self::getContainer()->getParameter('app.mail_dir') . '/' . $snapshot['path'];
        self::assertFileExists($path);
        self::assertFileExists($path . '.json');
        self::assertGreaterThanOrEqual(1, self::getContainer()->get(RetainMailRecords::class)());
        self::assertFileDoesNotExist($path);
        self::assertFileDoesNotExist($path . '.json');
        $row = self::getContainer()->get(Connection::class)->fetchAssociative('SELECT snapshot_path, content_pruned_at, payload, status FROM mail_intent WHERE id = ?', [$id]);
        self::assertIsArray($row);
        self::assertNull($row['snapshot_path']);
        self::assertNotNull($row['content_pruned_at']);
        self::assertNull($row['payload']);
        self::assertSame('cancelled', $row['status']);
    }

    public function testBackupLeaseAfterRetentionCommitNeverSeesAReferenceToMissingMime(): void
    {
        self::bootKernel();
        [$intent, $path] = $this->preparedOldIntent();
        $held = $this->holdCleanupAfterCommit();
        $this->retainWith($held);
        $lock = fopen(self::getContainer()->getParameter('app.mail_dir') . '/.snapshot.lock', 'c');
        self::assertIsResource($lock);

        try {
            self::assertTrue(flock($lock, LOCK_EX));
            $row = self::getContainer()->get(Connection::class)->fetchAssociative('SELECT snapshot_path, content_pruned_at FROM mail_intent WHERE id = ?', [$intent->id]);
            self::assertIsArray($row);
            self::assertNull($row['snapshot_path'], 'The database reference is cleared before file cleanup.');
            self::assertNotNull($row['content_pruned_at']);
            self::assertFileExists($path, 'An archive holding the lease can still copy the queued orphan.');
            self::assertSame($intent->id, self::getContainer()->get(Connection::class)->fetchOne('SELECT id FROM mail_content_erasure WHERE id = ?', [$intent->id]));
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }

        $held->releaseCallbacks();
        self::assertFileDoesNotExist($path);
        self::assertFileDoesNotExist($path . '.json');
        self::assertFalse(self::getContainer()->get(Connection::class)->fetchOne('SELECT id FROM mail_content_erasure WHERE id = ?', [$intent->id]));
    }

    public function testAStoppedProcessAfterCommitLeavesDurableCleanupForRetry(): void
    {
        self::bootKernel();
        [$intent, $path] = $this->preparedOldIntent();
        $held = $this->holdCleanupAfterCommit();
        $this->retainWith($held);
        $held->discardCallbacks();

        self::assertFileExists($path);
        self::assertSame($intent->id, self::getContainer()->get(Connection::class)->fetchOne('SELECT id FROM mail_content_erasure WHERE id = ?', [$intent->id]));
        self::assertGreaterThanOrEqual(1, self::getContainer()->get(DrainMailContentErasures::class)->drainPending());
        self::assertFileDoesNotExist($path);
        self::assertFileDoesNotExist($path . '.json');
        self::assertFalse(self::getContainer()->get(Connection::class)->fetchOne('SELECT id FROM mail_content_erasure WHERE id = ?', [$intent->id]));
    }

    /** @return array{MailIntent, string} */
    private function preparedOldIntent(): array
    {
        $id = Uuid::v7()->toRfc4122();
        $intent = MailIntent::queueWithId($id, 'contact-reply', Uuid::v7()->toRfc4122(), 'visitor', 'visitor@example.invalid', [], self::getContainer()->get(Clock::class)->now()->modify('-100 days'), null, null);
        $intent->claim('retention-test', $intent->createdAt, 600);
        self::getContainer()->get(MailIntents::class)->add($intent);
        $bytes = 'Message-ID: <' . $id . "@basic.invalid>\r\nX-Basic-Intent: " . $id . "\r\n\r\nOriginal";
        $snapshot = self::getContainer()->get(MailSnapshotStore::class)->stage($intent, $bytes, ['subject' => 'Original', 'html' => '<p>Original</p>', 'text' => 'Original']);
        $intent->prepare($snapshot['path'], hash('sha256', $bytes), $snapshot['sidecarSha256'], strlen($bytes), '<' . $id . '@basic.invalid>', 'Original');
        self::getContainer()->get(EntityManagerInterface::class)->flush();

        return [$intent, self::getContainer()->getParameter('app.mail_dir') . '/' . $snapshot['path']];
    }

    private function retainWith(Transaction $transaction): void
    {
        $container = self::getContainer();
        $retention = new RetainMailRecords($container->get(EntityManagerInterface::class), $container->get(MailContentErasures::class), $container->get(DrainMailContentErasures::class), $transaction, $container->get(Clock::class), new NullLogger());
        self::assertGreaterThanOrEqual(1, $retention());
    }

    private function holdCleanupAfterCommit(): PausedMailRetentionTransaction
    {
        return new PausedMailRetentionTransaction(self::getContainer()->get(Transaction::class));
    }
}

/** Holds the after-commit cleanup at the exact gap a backup or process crash can observe. */
final class PausedMailRetentionTransaction implements Transaction
{
    /** @var list<callable(): void> */
    private array $callbacks = [];

    public function __construct(private readonly Transaction $inner)
    {
    }

    public function run(callable $work): mixed
    {
        return $this->inner->run($work);
    }

    public function runWriting(callable $work): mixed
    {
        return $this->inner->runWriting($work);
    }

    public function afterCommit(callable $callback): void
    {
        $this->callbacks[] = $callback;
    }

    public function releaseCallbacks(): void
    {
        foreach ($this->callbacks as $callback) {
            $callback();
        }
        $this->callbacks = [];
    }

    public function discardCallbacks(): void
    {
        $this->callbacks = [];
    }
}
