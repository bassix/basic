<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Tests\Support\CommittedSettings;
use App\Tests\Support\WorkerStorage;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;

/** Actual handlers and contact erasure on separate committed connections; observes call admission, not remote recall. */
#[Group('serial')]
final class ParallelDeliveryErasureTest extends KernelTestCase
{
    use CommittedSettings;

    #[DataProvider('orders')]
    public function testNoNewTransportCallFollowsCompletedErasure(string $protocol, string $order): void
    {
        $connection = self::getContainer()->get(Connection::class);
        self::assertInstanceOf(Connection::class, $connection);
        $shared = DriverManager::getConnection($connection->getParams());
        $messagesBefore = $shared->fetchFirstColumn('SELECT id FROM messenger_messages');
        $contactId = Uuid::v7()->toRfc4122();
        $replyId = Uuid::v7()->toRfc4122();
        $intentId = Uuid::v7()->toRfc4122();
        $directory = sys_get_temp_dir() . '/delivery-erasure-' . bin2hex(random_bytes(8));
        self::assertTrue(mkdir($directory, 0700));
        $this->commitSettings($shared, 50);
        $shared->insert('contact_request', ['id' => $contactId, 'name' => 'Synthetic', 'email' => 'race@example.invalid', 'subject' => 'Synthetic', 'message' => 'private-race-canary-1006', 'locale' => 'en', 'status' => 'read', 'ip_hash' => str_repeat('a', 64), 'content_hash' => str_repeat('b', 64), 'extra' => '[]', 'created_at' => '2026-11-10 09:00:00']);
        $shared->insert('contact_reply', ['id' => $replyId, 'contact_id' => $contactId, 'subject' => 'Synthetic', 'message' => 'private-race-canary-1006', 'direction' => 'outgoing', 'created_at' => '2026-11-10 09:00:00']);
        $project = \dirname(__DIR__, 3);
        $process = static fn (string $action): Process => new Process([\PHP_BINARY, $project . '/tests/Support/delivery-erasure-race.php', $action, $protocol, $order, $contactId, $replyId, $intentId, $directory], $project, timeout: 25);
        $prepare = $process('prepare');
        $delivery = $process('deliver');
        $deletion = $process('delete');
        $path = null;

        try {
            $prepare->mustRun();

            /** @var array{path:string,sha256:string} $fixture */
            $fixture = json_decode($prepare->getOutput(), true, flags: JSON_THROW_ON_ERROR);
            $path = WorkerStorage::mail() . '/' . $fixture['path'];
            self::assertFileExists($path);
            $delivery->start();
            $this->awaitFile($directory . '/ready', $delivery);
            self::assertSame('imap' === $protocol ? 'accepted' : 'sending', $shared->fetchOne('SELECT status FROM mail_intent WHERE id = ?', [$intentId]));

            if ('imap' === $protocol) {
                self::assertSame(1, (int) $shared->fetchOne('SELECT append_attempts FROM mail_archive WHERE id = ?', [$intentId]), 'Pause follows the real persisted APPEND budget.');
            }
            $deletion->start();
            $this->awaitFile($directory . '/deleting', $deletion);

            if ('erasure-first' === $order) {
                $deletion->wait();
                self::assertSame(0, $deletion->getExitCode(), $deletion->getErrorOutput());
                self::assertFileExists($directory . '/deleted');
                self::assertFileDoesNotExist($path);
            } else {
                usleep(150000);
                self::assertTrue($deletion->isRunning(), 'Deletion waits through the side effect at the existing file lease.');
                self::assertFileDoesNotExist($directory . '/deleted');
            }
            touch($directory . '/release');
            $delivery->wait();
            $deletion->wait();
            self::assertSame(0, $delivery->getExitCode(), $delivery->getErrorOutput());
            self::assertSame(0, $deletion->getExitCode(), $deletion->getErrorOutput());
            self::assertFileDoesNotExist($directory . '/effect-after-erasure', 'No transport call may follow completed erasure.');
            self::assertFileExists($directory . '/deleted', 'A success or network exception releases the lease before result DB writes.');

            if ('erasure-first' === $order) {
                self::assertFileDoesNotExist($directory . '/effect', 'Cached MIME cannot be delivered or reconstructed after erasure.');
            } else {
                self::assertSame($fixture['sha256'], file_get_contents($directory . '/effect'));
            }
            self::assertFileDoesNotExist($path);
            self::assertFileDoesNotExist($path . '.json');
            self::assertNull($shared->fetchOne('SELECT snapshot_sha256 FROM mail_intent WHERE id = ?', [$intentId]));
            self::assertStringStartsWith('anonymized:', (string) $shared->fetchOne('SELECT address FROM mail_intent WHERE id = ?', [$intentId]));
            self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM mail_content_erasure WHERE id = ?', [$intentId]));
        } finally {
            touch($directory . '/release');

            foreach ([$delivery, $deletion] as $child) {
                if ($child->isRunning()) {
                    $child->wait();
                }
                $child->stop();
            }
            $shared->delete('mail_event', ['intent_id' => $intentId]);
            $shared->delete('mail_content_erasure', ['id' => $intentId]);
            $shared->delete('mail_archive', ['id' => $intentId]);
            $shared->delete('mail_intent', ['id' => $intentId]);
            $shared->delete('contact_reply', ['id' => $replyId]);
            $shared->delete('contact_request', ['id' => $contactId]);
            $shared->delete('contact_deletion', ['id' => $contactId]);
            $shared->delete('settings', ['id' => 1]);

            foreach (array_diff($shared->fetchFirstColumn('SELECT id FROM messenger_messages'), $messagesBefore) as $messageId) {
                $shared->delete('messenger_messages', ['id' => $messageId]);
            }

            if (null !== $path) {
                @unlink($path);
                @unlink($path . '.json');
            }

            $files = glob($directory . '/*');

            foreach (false === $files ? [] : $files as $file) {
                unlink($file);
            }
            rmdir($directory);
            $shared->close();
        }
    }

    /** @return iterable<string, array{string,string}> */
    public static function orders(): iterable
    {
        foreach (['smtp', 'imap'] as $protocol) {
            foreach (['erasure-first', 'delivery-first', 'network-failure'] as $order) {
                yield $protocol . '-' . $order => [$protocol, $order];
            }
        }
    }

    private function awaitFile(string $path, Process $process): void
    {
        $until = microtime(true) + 15;

        while (!is_file($path) && $process->isRunning() && microtime(true) < $until) {
            usleep(10000);
        }
        self::assertFileExists($path, $process->getErrorOutput() . $process->getOutput());
    }
}
