<?php

declare(strict_types=1);

namespace App\Tests\Integration\Identity;

use App\Tests\Support\AllTables;
use App\Tests\Support\CommittedSettings;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Process\Process;

/**
 * R-32-30 with processes of their own (issue 2829): a browser changes its password in one PHP process, with its own
 * kernel and database connection like a php-fpm worker, and stops at one instant of the change. A second process then
 * does what ends the session, to its end: the same browser signs out, a second browser of the person, signed in
 * before, ends the other sessions, or an administrator ends all sessions. The first process goes on, and its next request must be answered
 * 401, for a staff member and for a customer account of today. `AccountChangeOnItsWayTest` has the same instants
 * inside one process, and the confirmation of a new address as well. The rows are committed on a connection of their
 * own outside the test transaction and removed afterwards. CI runs this on SQLite, MariaDB and PostgreSQL.
 */
#[Group('serial')]
final class AccountChangeRaceTest extends KernelTestCase
{
    use AllTables;
    use CommittedSettings;

    private const string ACCOUNT = '01890000-0000-7000-8000-0000000ac001';

    /** What the processes write, in the order in which it can be removed. */
    private const array WRITTEN = ['app_session', 'remember_device', 'mail_event', 'mail_intent', 'messenger_messages', 'app_user', 'settings', 'rate_limit_states', 'lock_keys'];

    /** @return iterable<string, array{'ROLE_ADMIN'|'ROLE_CUSTOMER', 'hash'|'changed', 'end'|'end-others'|'sign-out', string, int}> */
    public static function instants(): iterable
    {
        foreach (['a staff member' => 'ROLE_ADMIN', 'a customer account of today' => 'ROLE_CUSTOMER'] as $who => $profile) {
            yield $who . ' signs out while the new password is hashed' => [$profile, 'hash', 'sign-out', 'signed out 204', 2];

            yield $who . ' signs out right after the write' => [$profile, 'changed', 'sign-out', 'signed out 204', 2];

            yield $who . ' ends the other sessions on a second device while the new password is hashed' => [$profile, 'hash', 'end-others', 'ended others 204', 2];
        }

        // Only a staff account has "End all sessions" in the administration.
        yield 'an administrator ends all sessions of a staff member right after the write' => ['ROLE_ADMIN', 'changed', 'end', 'ended', 3];
    }

    /**
     * @param 'ROLE_ADMIN'|'ROLE_CUSTOMER'  $profile who changes the password
     * @param 'hash'|'changed'              $gate    where the change stops: under the account lock before the write, or after it
     * @param 'end'|'end-others'|'sign-out' $between what the second process does meanwhile
     */
    #[DataProvider('instants')]
    public function testASessionOfAChangeOnItsWayEndsWithWhatHappenedMeanwhile(string $profile, string $gate, string $between, string $outcome, int $version): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $before = $this->rows($shared);
        self::assertSame(0, $before['app_user'], 'The test database holds no committed account.');
        self::assertSame(0, $before['settings'], 'The test database holds no committed settings row.');
        $files = new Filesystem();
        $dir = self::getContainer()->getParameter('kernel.project_dir') . '/var/account-change-race-' . bin2hex(random_bytes(6));
        $files->mkdir($dir, 0o700);
        $files->dumpFile($dir . '/gate', $gate);
        $files->dumpFile($dir . '/account', self::ACCOUNT);
        $files->dumpFile($dir . '/form', 'ROLE_CUSTOMER' === $profile ? 'account-login' : 'login');
        $this->commitSettings($shared, 50);
        // The format of the test hasher the processes use.
        $shared->insert('app_user', ['id' => self::ACCOUNT, 'email' => 'racing@example.org', 'display_name' => null, 'password_hash' => 'hash-of:correct horse battery staple', 'profiles' => '["' . $profile . '"]', 'status' => 'active', 'locale' => 'en', 'security_version' => 1, 'created_at' => '2031-03-01 10:00:00']);
        $issued = $shared->fetchOne("SELECT issued FROM customer_number WHERE origin = 'legacy' AND owner_id = ?", [self::ACCOUNT]);
        $change = $this->actor('change', $dir);

        try {
            if ('end-others' === $between) {
                $second = $this->actor('second', $dir);
                $second->run();
                self::assertSame([0, 'signed in'], [$second->getExitCode(), $second->getOutput()], $second->getErrorOutput());
            }
            $change->start();
            $this->awaitGate($change, $dir . '/reached');
            $other = $this->actor($between, $dir);
            $other->run();
            self::assertSame([0, $outcome], [$other->getExitCode(), $other->getOutput()], $other->getErrorOutput());
            $files->touch($dir . '/go');
            $change->wait();
            self::assertSame(0, $change->getExitCode(), $change->getErrorOutput() . $change->getOutput());

            self::assertSame('204 401', $change->getOutput(), 'The change counts, and the browser that made it is not signed in afterwards.');
            self::assertSame($version, (int) $shared->fetchOne('SELECT security_version FROM app_user WHERE id = ?', [self::ACCOUNT]));
            self::assertSame('hash-of:a new sentence for the race to keep', $shared->fetchOne('SELECT password_hash FROM app_user WHERE id = ?', [self::ACCOUNT]));
            self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [self::ACCOUNT]), 'No device of the account is left, not even a dead one.');
        } finally {
            $change->stop(0);
            $files->remove($dir);

            foreach (self::WRITTEN as $table) {
                $shared->executeStatement('DELETE FROM ' . $table);
            }

            // Remove only this fixture's reservation, after the deletion trigger retired it.
            if (is_string($issued)) {
                $shared->executeStatement('DELETE FROM customer_number WHERE issued = ? AND origin IS NULL AND owner_id IS NULL', [$issued]);
            }
        }
        $after = $this->rows($shared);
        $grown = array_filter(array_keys($after), static fn (string $table): bool => $after[$table] > ($before[$table] ?? 0));
        self::assertSame([], array_values($grown), 'No table holds more committed rows than before.');
    }

    private function actor(string $role, string $dir): Process
    {
        $projectDir = \dirname(__DIR__, 3);

        return new Process([\PHP_BINARY, $projectDir . '/tests/Support/account-change-race.php', $role, $dir], $projectDir, timeout: 180);
    }

    /** Waits until the process has written the file; a process that ended before fails the test with its output. */
    private function awaitGate(Process $process, string $file): void
    {
        for ($tries = 0; $tries < 2400; ++$tries) {
            clearstatcache();

            if (is_file($file)) {
                return;
            }
            self::assertTrue($process->isRunning(), 'The change ended before its gate: ' . $process->getErrorOutput() . $process->getOutput());
            usleep(50_000);
        }
        self::fail('The change did not reach its gate within two minutes.');
    }

    /** @return array<string, int> committed rows by table */
    private function rows(Connection $shared): array
    {
        $rows = [];

        foreach (self::allTables($shared) as $table) {
            $rows[$table] = (int) $shared->fetchOne('SELECT COUNT(*) FROM ' . $table);
        }
        ksort($rows);

        return $rows;
    }
}
