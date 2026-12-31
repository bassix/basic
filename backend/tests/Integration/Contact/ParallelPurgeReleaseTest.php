<?php

declare(strict_types=1);

namespace App\Tests\Integration\Contact;

use App\Tests\Support\CommittedSettings;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;

#[Group('serial')]
final class ParallelPurgeReleaseTest extends KernelTestCase
{
    use CommittedSettings;

    #[DataProvider('orders')]
    public function testTrashRechecksCurrentEligibilityInsideAdmission(string $action, bool $releaseFirst, string $competingAction = 'release'): void
    {
        $connection = self::getContainer()->get(Connection::class);
        self::assertInstanceOf(Connection::class, $connection);
        $shared = DriverManager::getConnection($connection->getParams());
        $messagesBefore = $shared->fetchFirstColumn('SELECT id FROM messenger_messages');
        $id = Uuid::v7()->toRfc4122();
        $replyId = Uuid::v7()->toRfc4122();
        $directory = sys_get_temp_dir() . '/purge-race-' . bin2hex(random_bytes(8));
        self::assertTrue(mkdir($directory, 0700));
        $this->commitSettings($shared, 50, notifyOperator: false, confirmation: true);
        $shared->insert('contact_request', ['id' => $id, 'name' => 'Synthetic visitor', 'email' => 'purge-race@example.invalid', 'subject' => null, 'message' => 'Synthetic preserved request', 'locale' => 'en', 'status' => 'spam', 'ip_hash' => str_repeat('a', 64), 'content_hash' => str_repeat('b', 64), 'extra' => '[]', 'created_at' => '2031-03-01 09:00:00']);
        $shared->insert('contact_reply', [
            'id'         => $replyId,
            'contact_id' => $id,
            'subject'    => 'Synthetic',
            'message'    => 'Synthetic preserved reply',
            'direction'  => 'outgoing',
            'created_at' => '2031-03-01 09:00:00',
        ]);
        $project = \dirname(__DIR__, 3);
        $purge = new Process([\PHP_BINARY, $project . '/tests/Support/purge-release-race.php', $action, $id, $directory . '/purge', $directory . '/continue'], $project, timeout: 30);
        $release = new Process([
            \PHP_BINARY,
            $project . '/tests/Support/purge-release-race.php',
            $competingAction,
            $id,
            $directory . '/release',
            $directory . '/continue',
        ], $project, timeout: 30);

        try {
            $purge->start();
            $this->awaitFile($directory . '/purge', $purge);
            $release->start();
            $this->awaitFile($directory . '/release', $release);

            if ($releaseFirst) {
                $release->wait();
            } else {
                usleep(150_000);
                self::assertTrue($release->isRunning(), 'Release waits for a purge holding actual admission.');
            }
            touch($directory . '/continue');
            $purge->wait();
            $release->wait();
            self::assertSame(0, $purge->getExitCode(), $purge->getErrorOutput());
            self::assertSame(0, $release->getExitCode(), $release->getErrorOutput());
            self::assertSame($releaseFirst ? '0' : '1', $purge->getOutput());
            $deleted = 'delete' === $competingAction;
            $restored = 'restore' === $competingAction;
            self::assertSame($releaseFirst ? ($deleted ? 'deleted' : ($restored ? 'restored' : 'released')) : 'refused', $release->getOutput());
            $expectedStatus = $deleted ? false : ($releaseFirst ? ($restored ? 'spam' : 'new') : 'trash');
            $status = $shared->fetchOne('SELECT status FROM contact_request WHERE id = ?', [$id]);
            self::assertSame($expectedStatus, $status);
            self::assertSame($deleted ? false : 'Synthetic preserved reply', $shared->fetchOne('SELECT message FROM contact_reply WHERE id = ?', [$replyId]));
            $expectedIntents = $releaseFirst && !$deleted && !$restored ? 1 : 0;
            $intents = $shared->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE record_id = ? AND payload IS NOT NULL', [$id]);
            self::assertSame($expectedIntents, (int) $intents);
            self::assertSame($deleted ? $id : false, $shared->fetchOne('SELECT id FROM contact_deletion WHERE id = ?', [$id]));
        } finally {
            touch($directory . '/continue');

            foreach ([$purge, $release] as $process) {
                if ($process->isRunning()) {
                    $process->wait();
                }
                $process->stop();
            }
            $shared->executeStatement('DELETE FROM mail_event WHERE intent_id IN (SELECT id FROM mail_intent WHERE record_id = ?)', [$id]);
            $shared->executeStatement('DELETE FROM mail_content_erasure WHERE id IN (SELECT id FROM mail_intent WHERE record_id = ?)', [$id]);
            $shared->delete('mail_intent', ['record_id' => $id]);

            foreach (array_diff($shared->fetchFirstColumn('SELECT id FROM messenger_messages'), $messagesBefore) as $messageId) {
                $shared->delete('messenger_messages', ['id' => $messageId]);
            }
            $shared->delete('contact_activity', ['contact_id' => $id]);
            $shared->delete('contact_reply', ['contact_id' => $id]);
            $shared->delete('contact_request', ['id' => $id]);
            $shared->delete('contact_deletion', ['id' => $id]);
            $shared->delete('module_settings', ['module' => 'contact']);
            $shared->delete('settings', ['id' => 1]);

            foreach (['purge', 'release', 'continue'] as $file) {
                @unlink($directory . '/' . $file);
            }
            rmdir($directory);
            $shared->close();
        }
    }

    /** @return iterable<string, array{0: string, 1: bool, 2?: string}> */
    public static function orders(): iterable
    {
        yield 'release wins after stale purge selection' => ['purge-before-lock', true];

        yield 'release wins with an existing server read snapshot' => ['purge-before-lock-snapshot', true];

        yield 'trash wins before waiting release' => ['purge-after-lock', false];

        yield 'staff deletion wins after stale selection' => ['purge-before-lock', true, 'delete'];

        yield 'staff restore restarts the period after stale selection' => ['purge-before-lock', true, 'restore'];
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
