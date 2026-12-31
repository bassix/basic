<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\MailStorageBusy;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Infrastructure\Persistence\FilesystemMailSnapshotStore;
use App\Core\Mail\Infrastructure\Persistence\LockedMailSnapshotStore;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MediaLockFixture;
use App\Tests\Support\MutableClock;
use App\Tests\Support\RecordingTransport;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;

/**
 * A backup holds the private mail files for as long as it copies them (#2095). A contact mail that meets it waits, however long that takes:
 * it is never marked failed or unknown for that reason, and it goes out exactly once afterwards.
 */
#[Group('critical')]
#[Group('serial')]
final class MailDuringBackupTest extends KernelTestCase
{
    private const int CLAIM_TIMEOUT = 600;

    private string $root = '';

    protected function setUp(): void
    {
        $this->root = MediaLockFixture::createDirectory();
        MailWorker::settings(self::getContainer());
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->root);
        parent::tearDown();
    }

    public function testAContactMailWaitsForTheEndOfTheBackupAndIsSentOnce(): void
    {
        $message = $this->contactMail();
        $server = new RecordingTransport();
        $clock = new MutableClock();
        $worker = MailWorker::handler(self::getContainer(), $server, clock: $clock, snapshotsOverride: $this->store());
        $backup = proc_open([\PHP_BINARY, \dirname(__DIR__, 3) . '/bin/mail-lock.php', $this->root], [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes);
        self::assertIsResource($backup);
        self::assertSame("locked\n", fgets($pipes[1]));

        // More tries than a rejected mail gets, over more time than two expired claims need to become "unknown".
        for ($try = 1; $try <= MailIntent::MAX_ATTEMPTS + 2; ++$try) {
            $worker($message);
            $this->assertWaiting($message);
            $clock->advance(self::CLAIM_TIMEOUT);
        }
        self::assertCount(0, $server->accepted);
        fwrite($pipes[0], "release\n");
        array_map(fclose(...), $pipes);
        self::assertSame(0, proc_close($backup));

        $worker($message);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent(self::getContainer(), $message)->status());
        self::assertCount(1, $server->accepted);
    }

    public function testAMailThatMeetsTheBackupRightBeforeTheDeliveryWaitsAsWell(): void
    {
        $message = $this->contactMail();
        $server = new RecordingTransport();
        $worker = MailWorker::handler(self::getContainer(), $server, snapshotsOverride: $this->busyAtDelivery($this->store(), 2));

        foreach ([1, 2] as $ignored) {
            $worker($message);
            $this->assertWaiting($message);
        }
        self::assertCount(0, $server->accepted);
        $worker($message);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent(self::getContainer(), $message)->status());
        self::assertCount(1, $server->accepted);
    }

    private function contactMail(): SendMailIntent
    {
        return MailWorker::queue(self::getContainer(), fields: ['name' => 'Ada', 'email' => 'ada@example.net', 'subject' => 'Hello', 'message' => 'Hello there'], occasion: 'contact-operator');
    }

    private function assertWaiting(SendMailIntent $message): void
    {
        $intent = MailWorker::intent(self::getContainer(), $message);
        self::assertSame(MailIntentStatus::Queued, $intent->status());
        self::assertSame(0, $intent->attempts(), 'Waiting is no failed attempt.');
        self::assertSame(0, $intent->takeovers());
        self::assertNull($intent->claimedBy(), 'Another worker can take it at once.');
        self::assertNull($intent->failureReason());
    }

    private function store(): LockedMailSnapshotStore
    {
        return new LockedMailSnapshotStore(new FilesystemMailSnapshotStore($this->root), self::getContainer()->get(Connection::class), $this->root, 0);
    }

    private function busyAtDelivery(MailSnapshotStore $store, int $times): MailSnapshotStore
    {
        return new class($store, $times) implements MailSnapshotStore {
            public function __construct(private readonly MailSnapshotStore $store, private int $times)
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
                if ($this->times-- > 0) {
                    throw new MailStorageBusy();
                }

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
    }
}
