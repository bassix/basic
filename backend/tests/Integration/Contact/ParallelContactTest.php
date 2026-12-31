<?php

declare(strict_types=1);

namespace App\Tests\Integration\Contact;

use App\Tests\Support\CommittedSettings;
use App\Tests\Support\FormTokenHelpers;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;

/**
 * Concurrency of the contact intake (R-95-11, R-95-18, R-95-62 "parallel requests do not exceed the limits"): four PHP
 * processes, each with its own database connection like php-fpm workers or hosts, post at the same time. Identical
 * submissions of one client leave exactly one row; with one slot left in the intake budget, different clients fill
 * exactly that slot and the others are refused with 429. The processes commit on their own connections, outside the test transaction,
 * so the settings row is committed before and every shared row is removed afterwards.
 */
#[Group('serial')]
final class ParallelContactTest extends KernelTestCase
{
    use CommittedSettings;
    use FormTokenHelpers;

    private const int PROCESSES = 4;

    public function testConcurrentIdenticalSubmissionsLeaveOneRowAndConcurrentClientsNeverExceedTheIntakeBudget(): void
    {
        self::bootKernel();
        $connection = self::getContainer()->get(Connection::class);
        self::assertInstanceOf(Connection::class, $connection);
        $shared = DriverManager::getConnection($connection->getParams());
        self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM settings'), 'The test database holds no committed settings row.');
        $token = self::forge(self::now() - 60, self::now() - 60);
        $payload = static fn (string $email): string => json_encode($token + ['name' => 'Parallel Visitor', 'email' => $email, 'message' => 'The same request sent from several workers at the same moment.', 'consent' => true, 'locale' => 'en', 'hp' => ''], \JSON_THROW_ON_ERROR);

        try {
            $this->commitSettings($shared, 50);
            $counts = $this->hammer(array_fill(0, self::PROCESSES, [$payload('same@example.org'), '203.0.113.50']));
            // The e-mail limit of 3 per hour is consumed before the duplicate check: three identical submissions are answered 202, the fourth 429 (R-95-12).
            self::assertSame([202 => 3, 429 => self::PROCESSES - 3], $counts);
            self::assertSame(['new'], $shared->fetchFirstColumn('SELECT status FROM contact_request'), 'Exactly one row for the same client and content (R-95-11).');

            // One accepted row exists: a budget of two leaves exactly one slot for the four competing clients.
            $shared->update('settings', ['budget_intake_per_hour' => 2], ['id' => 1]);
            $competitors = [];

            for ($i = 1; $i <= self::PROCESSES; ++$i) {
                $competitors[] = [$payload('visitor' . $i . '@example.org'), '198.51.100.' . $i];
            }
            $counts = $this->hammer($competitors);
            self::assertSame([202 => 1, 429 => self::PROCESSES - 1], $counts, 'One slot was left in the intake budget (R-95-18).');
            self::assertSame(['new', 'new'], $shared->fetchFirstColumn('SELECT status FROM contact_request'));
        } finally {
            foreach (['contact_request', 'rate_limit_states', 'lock_keys'] as $table) {
                $shared->executeStatement('DELETE FROM ' . $table);
            }
            $shared->delete('settings', ['id' => 1]);
        }
    }

    /**
     * @param list<array{string, string}> $runs payload and client address per process
     *
     * @return array<int, int> status code to count over all processes
     */
    private function hammer(array $runs): array
    {
        $projectDir = \dirname(__DIR__, 3);
        $processes = [];

        foreach ($runs as [$payload, $client]) {
            $process = new Process([\PHP_BINARY, $projectDir . '/tests/Support/contact-hammer.php', $payload, $client, '1'], $projectDir, timeout: 120);
            $process->start();
            $processes[] = $process;
        }
        $counts = [];

        foreach ($processes as $process) {
            $process->wait();
            self::assertSame(0, $process->getExitCode(), $process->getErrorOutput() . $process->getOutput());
            $statuses = json_decode($process->getOutput(), true, 512, \JSON_THROW_ON_ERROR);
            self::assertIsArray($statuses);

            foreach ($statuses as $status => $count) {
                self::assertIsInt($count);
                $counts[(int) $status] = ($counts[(int) $status] ?? 0) + $count;
            }
        }
        ksort($counts);

        return $counts;
    }
}
