<?php

declare(strict_types=1);

namespace App\Tests\Integration\Identity;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;

/**
 * R-32-35: the two only active admins deactivate, demote or trash then permanently delete each other in two PHP processes with their own database
 * connections at the same instant; the global lock `users-admin-invariant` and the re-check against the committed rows
 * leave exactly one active admin. The rows are committed outside the test transaction and removed afterwards. CI runs
 * this on SQLite, MariaDB and PostgreSQL.
 */
#[Group('serial')]
final class ParallelLastAdminTest extends KernelTestCase
{
    private const string ANNA = '01890000-0000-7000-8000-0000000fff01';

    private const string BEN = '01890000-0000-7000-8000-0000000fff02';

    /** @return iterable<string, array{string}> */
    public static function modes(): iterable
    {
        yield 'deactivation' => ['deactivate'];

        yield 'demotion' => ['demote'];

        yield 'deletion' => ['delete'];
    }

    #[DataProvider('modes')]
    public function testTwoAdminsRemovingEachOtherLeaveOneActiveAdmin(string $mode): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM app_user'), 'The test database holds no committed account.');

        foreach ([self::ANNA => 'anna@example.org', self::BEN => 'ben@example.org'] as $id => $email) {
            $shared->insert('app_user', ['id' => $id, 'email' => $email, 'display_name' => null, 'password_hash' => 'x', 'profiles' => '["ROLE_ADMIN"]', 'status' => 'active', 'locale' => 'en', 'security_version' => 1, 'created_at' => '2031-03-04 09:00:00']);
        }

        try {
            self::assertSame(['changed', 'refused last_admin'], $this->hammer([[$mode, self::ANNA . ':' . self::BEN], [$mode, self::BEN . ':' . self::ANNA]]));
            $admins = array_filter(
                $shared->fetchAllAssociative('SELECT status, profiles FROM app_user'),
                static fn (array $row): bool => 'active' === $row['status'] && str_contains((string) $row['profiles'], 'ROLE_ADMIN'),
            );
            self::assertCount(1, $admins);

            if ('delete' === $mode) {
                self::assertSame(1, (int) $shared->fetchOne('SELECT COUNT(*) FROM app_user'), 'The other account was purged, not merely deactivated.');
            }
        } finally {
            foreach (['app_user', 'invitation', 'password_reset_request', 'lock_keys'] as $table) {
                $shared->executeStatement('DELETE FROM ' . $table);
            }
        }
    }

    /**
     * @param list<array{string, string}> $commands
     *
     * @return list<string> the sorted results of all processes
     */
    private function hammer(array $commands): array
    {
        $projectDir = \dirname(__DIR__, 3);
        $start = (string) (microtime(true) + 3);
        $processes = [];

        foreach ($commands as [$mode, $subject]) {
            $process = new Process([\PHP_BINARY, $projectDir . '/tests/Support/invitation-hammer.php', $mode, $subject, $start], $projectDir, timeout: 120);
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
