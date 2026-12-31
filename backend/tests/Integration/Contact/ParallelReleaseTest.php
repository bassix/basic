<?php

declare(strict_types=1);

namespace App\Tests\Integration\Contact;

use App\Tests\Support\CommittedSettings;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;

/**
 * R-95-13 "the release executes the delivery plan exactly once" under concurrency: four PHP processes, each with its
 * own database connection like php-fpm workers or hosts, release the same spam request at the same instant. Exactly
 * one wins, the request is `new` and its plan (here the visitor confirmation) exists once. The processes commit
 * outside the test transaction, so the rows are written on a connection of their own and removed afterwards.
 */
#[Group('serial')]
final class ParallelReleaseTest extends KernelTestCase
{
    use CommittedSettings;

    private const int PROCESSES = 4;

    public function testConcurrentReleasesPlanTheDeliveryExactlyOnce(): void
    {
        self::bootKernel();
        $connection = self::getContainer()->get(Connection::class);
        self::assertInstanceOf(Connection::class, $connection);
        $shared = DriverManager::getConnection($connection->getParams());
        self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM settings'), 'The test database holds no committed settings row.');
        $eventsBefore = (int) $shared->fetchOne('SELECT COUNT(*) FROM mail_event');
        $id = '01890000-0000-7000-8000-00000000a11a';

        try {
            // Without an operator notification the plan is the confirmation alone: one intent, independent of the operator row.
            $this->commitSettings($shared, 50, notifyOperator: false, confirmation: true);
            $shared->insert('contact_request', ['id' => $id, 'name' => 'Parallel Visitor', 'email' => 'parallel@example.org', 'subject' => null, 'message' => 'Released by several admins at once.', 'locale' => 'en', 'status' => 'spam', 'ip_hash' => str_repeat('a', 64), 'content_hash' => str_repeat('b', 64), 'extra' => '[]', 'created_at' => '2031-03-04 09:00:00']);

            $results = $this->hammer($id);

            self::assertSame(['refused', 'refused', 'refused', 'released'], $results);
            self::assertSame(['new'], $shared->fetchFirstColumn('SELECT status FROM contact_request'));
            self::assertSame([[$id, 'contact-confirmation']], array_map(array_values(...), $shared->fetchAllAssociative('SELECT record_id, occasion FROM mail_intent')));
            self::assertSame(1, (int) $shared->fetchOne('SELECT COUNT(*) FROM messenger_messages'));
        } finally {
            // The child commits the queued event outside DAMA; remove it before deleting its intent.
            $shared->executeStatement('DELETE FROM mail_event WHERE intent_id IN (SELECT id FROM mail_intent WHERE record_id = ?)', [$id]);

            foreach (['mail_intent', 'messenger_messages', 'contact_request', 'lock_keys'] as $table) {
                $shared->executeStatement('DELETE FROM ' . $table);
            }
            $shared->delete('module_settings', ['module' => 'contact']);
            $shared->delete('settings', ['id' => 1]);
            self::assertSame($eventsBefore, (int) $shared->fetchOne('SELECT COUNT(*) FROM mail_event'), 'Release leaves no committed mail events for later tests.');
            $shared->close();
        }
    }

    /** @return list<string> the sorted results of all processes */
    private function hammer(string $id): array
    {
        $projectDir = \dirname(__DIR__, 3);
        $start = (string) (microtime(true) + 3);
        $processes = [];

        for ($i = 0; $i < self::PROCESSES; ++$i) {
            $process = new Process([\PHP_BINARY, $projectDir . '/tests/Support/release-hammer.php', $id, $start], $projectDir, timeout: 120);
            $process->start();
            $processes[] = $process;
        }
        $results = [];

        foreach ($processes as $process) {
            $process->wait();
            self::assertSame(0, $process->getExitCode(), $process->getErrorOutput() . $process->getOutput());
            $results[] = $process->getOutput();
        }
        sort($results);

        return $results;
    }
}
