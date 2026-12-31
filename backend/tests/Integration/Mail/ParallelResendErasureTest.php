<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Tests\Support\CommittedSettings;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;

/** Each contender runs the real application on its own committed connection, with a deterministic admission barrier. */
#[Group('serial')]
final class ParallelResendErasureTest extends KernelTestCase
{
    use CommittedSettings;

    #[DataProvider('orders')]
    public function testDeletionAndResendShareAdmissionUntilCommit(string $firstAction, string $secondAction): void
    {
        $connection = self::getContainer()->get(Connection::class);
        self::assertInstanceOf(Connection::class, $connection);
        $shared = DriverManager::getConnection($connection->getParams());
        $messagesBefore = $shared->fetchFirstColumn('SELECT id FROM messenger_messages');
        $contactId = Uuid::v7()->toRfc4122();
        $replyId = Uuid::v7()->toRfc4122();
        $intentId = Uuid::v7()->toRfc4122();
        $directory = sys_get_temp_dir() . '/resend-race-' . bin2hex(random_bytes(8));
        self::assertTrue(mkdir($directory, 0700));
        $this->commitSettings($shared, 50, notifyOperator: false, confirmation: true);
        $shared->insert('contact_request', ['id' => $contactId, 'name' => 'Synthetic visitor', 'email' => 'resend-race@example.invalid', 'subject' => 'Synthetic', 'message' => 'private-original-canary-985', 'locale' => 'en', 'status' => 'read', 'ip_hash' => str_repeat('a', 64), 'content_hash' => str_repeat('b', 64), 'extra' => '[]', 'created_at' => '2031-03-04 09:00:00']);
        $shared->insert('contact_reply', ['id' => $replyId, 'contact_id' => $contactId, 'subject' => 'Synthetic', 'message' => 'private-reply-canary-985', 'direction' => 'outgoing', 'created_at' => '2031-03-04 09:00:00']);
        $shared->insert('mail_intent', ['id' => $intentId, 'occasion' => 'contact-reply', 'record_id' => $replyId, 'role' => 'visitor', 'address' => 'resend-race@example.invalid', 'payload' => null, 'status' => 'accepted', 'attempts' => 1, 'takeovers' => 0, 'created_at' => '2031-03-04 09:00:00']);
        $project = \dirname(__DIR__, 3);
        $first = new Process([\PHP_BINARY, $project . '/tests/Support/resend-erasure-race.php', $firstAction, $contactId, $intentId, $directory . '/first', $directory . '/release'], $project, timeout: 30);
        $second = new Process([\PHP_BINARY, $project . '/tests/Support/resend-erasure-race.php', $secondAction, $contactId, $intentId, $directory . '/second', $directory . '/release'], $project, timeout: 30);

        try {
            $first->start();
            $this->awaitFile($directory . '/first', $first);
            $second->start();
            $this->awaitFile($directory . '/second', $second);
            usleep(150_000);
            $waited = $second->isRunning();
            self::assertTrue(touch($directory . '/release'));
            $first->wait();
            $second->wait();
            self::assertSame(0, $first->getExitCode(), $first->getErrorOutput());
            self::assertSame(0, $second->getExitCode(), $second->getErrorOutput());
            $resendResult = 'hold-delete' === $firstAction ? $second->getOutput() : $first->getOutput();
            self::assertSame('deleted', 'hold-delete' === $firstAction ? $first->getOutput() : $second->getOutput());

            if ('hold-delete' === $firstAction) {
                self::assertSame('refused', $resendResult);
                self::assertSame(1, (int) $shared->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE record_id = ?', [$replyId]), 'Deletion first cannot admit a new private intent.');
            } else {
                self::assertTrue(Uuid::isValid($resendResult), $resendResult);
                self::assertSame($intentId, $shared->fetchOne('SELECT resend_of FROM mail_intent WHERE id = ?', [$resendResult]));
                self::assertSame(2, (int) $shared->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE record_id = ?', [$replyId]), 'Resend first is a real newly queued intent, then erased by the following deletion.');
            }
            self::assertFalse($shared->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$contactId]));
            self::assertFalse($shared->fetchOne('SELECT id FROM contact_reply WHERE id = ?', [$replyId]));
            self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE record_id = ? AND (payload IS NOT NULL OR address NOT LIKE ?)', [$replyId, 'anonymized:%']));
            self::assertTrue($waited, 'The competing operation must wait at the actual shared admission boundary.');
        } finally {
            touch($directory . '/release');

            foreach ([$first, $second] as $process) {
                if ($process->isRunning()) {
                    $process->wait();
                }
            }
            $first->stop();
            $second->stop();
            $shared->executeStatement('DELETE FROM mail_event WHERE intent_id IN (SELECT id FROM mail_intent WHERE record_id = ?)', [$replyId]);
            $shared->executeStatement('DELETE FROM mail_content_erasure WHERE id IN (SELECT id FROM mail_intent WHERE record_id = ?)', [$replyId]);
            $shared->delete('mail_intent', ['record_id' => $replyId]);

            foreach (array_diff($shared->fetchFirstColumn('SELECT id FROM messenger_messages'), $messagesBefore) as $messageId) {
                $shared->delete('messenger_messages', ['id' => $messageId]);
            }
            $shared->delete('contact_reply', ['contact_id' => $contactId]);
            $shared->delete('contact_request', ['id' => $contactId]);
            $shared->delete('contact_deletion', ['id' => $contactId]);
            $shared->delete('module_settings', ['module' => 'contact']);
            $shared->delete('settings', ['id' => 1]);

            foreach (['first', 'second', 'release'] as $file) {
                @unlink($directory . '/' . $file);
            }
            rmdir($directory);
            $shared->close();
        }
    }

    /** @return iterable<string, array{string,string}> */
    public static function orders(): iterable
    {
        yield 'deletion first refuses the waiting resend' => ['hold-delete', 'resend'];

        yield 'resend first is included in the waiting erasure' => ['hold-resend', 'delete'];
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
