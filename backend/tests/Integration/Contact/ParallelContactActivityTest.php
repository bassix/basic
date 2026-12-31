<?php

declare(strict_types=1);

namespace App\Tests\Integration\Contact;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;

/** Real independent connections prove both commit orders, including a stale contact read before deletion. */
#[Group('serial')]
final class ParallelContactActivityTest extends KernelTestCase
{
    #[DataProvider('orders')]
    public function testConcurrentNoteAndDeletionCannotLeavePrivateActivity(string $firstAction, string $secondAction, string $firstResult, string $secondResult): void
    {
        $connection = self::getContainer()->get(Connection::class);
        self::assertInstanceOf(Connection::class, $connection);
        $shared = DriverManager::getConnection($connection->getParams());
        $id = Uuid::v7()->toRfc4122();
        $directory = sys_get_temp_dir() . '/contact-race-' . bin2hex(random_bytes(8));
        self::assertTrue(mkdir($directory, 0700));
        $shared->insert('contact_request', ['id' => $id, 'name' => 'Synthetic visitor', 'email' => 'race@example.invalid', 'subject' => null, 'message' => 'Synthetic race request', 'locale' => 'en', 'status' => 'read', 'ip_hash' => str_repeat('a', 64), 'content_hash' => str_repeat('b', 64), 'extra' => '[]', 'created_at' => '2031-03-04 09:00:00']);
        $project = \dirname(__DIR__, 3);
        $first = new Process([\PHP_BINARY, $project . '/tests/Support/contact-activity-race.php', $firstAction, $id, $directory . '/first', $directory . '/release'], $project, timeout: 30);
        $second = new Process([\PHP_BINARY, $project . '/tests/Support/contact-activity-race.php', $secondAction, $id, $directory . '/second', $directory . '/release'], $project, timeout: 30);

        try {
            $first->start();
            $this->awaitFile($directory . '/first', $first);
            $second->start();
            $this->awaitFile($directory . '/second', $second);
            usleep(100_000);
            self::assertTrue($second->isRunning(), 'The competing mutation must wait for the parent transaction.');
            self::assertTrue(touch($directory . '/release'));
            $first->wait();
            $second->wait();
            self::assertSame(0, $first->getExitCode(), $first->getErrorOutput());
            self::assertSame(0, $second->getExitCode(), $second->getErrorOutput());
            self::assertSame($firstResult, $first->getOutput());
            self::assertSame($secondResult, $second->getOutput());
            self::assertFalse($shared->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]));
            self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM contact_activity WHERE contact_id = ?', [$id]));
        } finally {
            touch($directory . '/release');
            $first->stop();
            $second->stop();
            $shared->delete('contact_activity', ['contact_id' => $id]);
            $shared->delete('contact_request', ['id' => $id]);
            $shared->delete('contact_deletion', ['id' => $id]);

            foreach (['first', 'second', 'release'] as $file) {
                @unlink($directory . '/' . $file);
            }
            rmdir($directory);
            $shared->close();
        }
    }

    /** @return iterable<string, array{string,string,string,string}> */
    public static function orders(): iterable
    {
        yield 'delete commits before waiting note' => ['hold-delete', 'note', 'deleted', 'missing'];

        yield 'note commits before waiting deletion' => ['hold-note', 'delete', 'noted', 'deleted'];
    }

    private function awaitFile(string $path, Process $process): void
    {
        $until = microtime(true) + 15;

        while (!is_file($path) && $process->isRunning() && microtime(true) < $until) {
            usleep(10_000);
        }
        self::assertFileExists($path, $process->getErrorOutput() . $process->getOutput());
    }
}
