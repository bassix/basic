<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Infrastructure\Persistence\FilesystemMailSnapshotStore;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;

#[Group('critical')]
final class MailSmtpWireSnapshotTest extends KernelTestCase
{
    public function testFailedDirectorySyncPreventsSnapshotMetadataAndSmtpAndCanRecover(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container, role: 'admin-test', fields: ['message' => 'Synthetic durability failure.'], occasion: 'mail-account-test');
        $root = realpath(sys_get_temp_dir()) . '/basic-mail-ack-' . bin2hex(random_bytes(6));
        $state = new \stdClass();
        $state->fail = true;
        $store = new FilesystemMailSnapshotStore($root, static function (mixed $stream) use ($state): bool {
            self::assertIsResource($stream);
            $path = stream_get_meta_data($stream)['uri'] ?? throw new \LogicException('Native file stream URI missing.');

            return (!is_dir($path) || !$state->fail) && fsync($stream);
        });
        $transport = new RecordingTransport();

        try {
            MailWorker::handler($container, $transport, snapshotsOverride: $store)($message);
            $intent = MailWorker::intent($container, $message);
            self::assertSame(MailIntentStatus::Failed, $intent->status());
            self::assertNull($intent->snapshotPath());
            self::assertNull($intent->snapshotSha256());
            self::assertCount(0, $transport->accepted);
            $state->fail = false;
            $intent->restart();
            $manager = $container->get(EntityManagerInterface::class);
            self::assertInstanceOf(EntityManagerInterface::class, $manager);
            $manager->flush();
            MailWorker::handler($container, $transport, snapshotsOverride: $store)($message);
            $intent = MailWorker::intent($container, $message);
            self::assertSame(MailIntentStatus::Accepted, $intent->status());
            self::assertCount(1, $transport->accepted);
            self::assertNotNull($intent->snapshotSha256());
            self::assertNotEmpty($store->read($intent));
        } finally {
            $store->delete(MailWorker::intent($container, $message));
            @rmdir($root . '/2026/11');
            @rmdir($root . '/2026');
            @rmdir($root);
        }
    }

    public function testRealSmtpDataEqualsTheStoredBusinessMimeByteForByte(): void
    {
        $capturePath = tempnam(sys_get_temp_dir(), 'basic-smtp-data-');
        self::assertIsString($capturePath);
        chmod($capturePath, 0600);
        $process = proc_open([PHP_BINARY, dirname(__DIR__, 2) . '/Support/fake-smtp-handshake.php', 'capture-data', $capturePath], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
        self::assertIsResource($process);
        $transport = null;

        try {
            $portLine = fgets($pipes[1]);
            self::assertIsString($portLine);
            self::assertMatchesRegularExpression('/^PORT=\d+/', $portLine);
            $container = self::getContainer();
            MailWorker::settings($container);
            $message = MailWorker::queue($container, role: 'admin-test', fields: ['message' => 'Synthetic business mail.'], occasion: 'mail-account-test');
            $events = $container->get(EventDispatcherInterface::class);
            self::assertInstanceOf(EventDispatcherInterface::class, $events);
            $transport = new EsmtpTransport('127.0.0.1', (int) substr(trim($portLine), 5), false, $events);
            $transport->setAutoTls(false);
            MailWorker::handler($container, $transport)($message);
            $transport->stop();
            $intent = MailWorker::intent($container, $message);
            self::assertSame(MailIntentStatus::Accepted, $intent->status());
            $snapshots = $container->get(MailSnapshotStore::class);
            self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
            $snapshot = $snapshots->read($intent);
            $wire = file_get_contents($capturePath);
            self::assertIsString($wire);
            self::assertStringEndsWith("\r\n", $snapshot);
            self::assertSame($snapshot, $wire, 'SMTP DATA after dot unstuffing must equal the immutable EML.');
            $commands = stream_get_contents($pipes[1]);
            self::assertIsString($commands);
            self::assertStringContainsString('DATA', $commands);
        } finally {
            if ($transport instanceof EsmtpTransport) {
                $transport->stop();
            }
            fclose($pipes[1]);
            fclose($pipes[2]);
            proc_terminate($process);
            proc_close($process);
            unlink($capturePath);
        }
    }
}
