<?php

declare(strict_types=1);

namespace App\Tests\Integration\CustomerAccount;

use App\Tests\Support\AllTables;
use App\Tests\Support\CommittedSettings;
use App\Tests\Support\PersonKernel;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\ParameterType;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Process\Process;

/**
 * R-31-39 with processes of their own (#2509): a browser changes its password in one PHP process, with its own
 * kernel and database connection like a php-fpm worker, and stops at one instant of the change. A second process
 * then does what ends the session, to its end: staff end all sessions, or the same browser signs out. The first
 * process goes on, and its next request must be answered 401. `CustomerChangeOnItsWayTest` has the same instants
 * inside one process. The rows are committed on a connection of their own outside the test transaction and removed
 * afterwards. CI runs this on SQLite, MariaDB and PostgreSQL.
 */
#[Group('serial')]
final class CustomerChangeRaceTest extends KernelTestCase
{
    use AllTables;
    use CommittedSettings;

    private const string CUSTOMER = '01890000-0000-7000-8000-0000000cc001';

    private const string PERSON = '01890000-0000-7000-8000-00000000c9e5';

    private const string ACCOUNT = '01890000-0000-7000-8000-0000000cc002';

    /** What the processes write, in the order in which it can be removed. */
    private const array WRITTEN = ['customer_session', 'remember_device', 'mail_event', 'mail_intent', 'messenger_messages', 'customer_account', 'customer_person', 'customer', 'module_state', 'settings', 'rate_limit_states', 'lock_keys'];

    /** @return iterable<string, array{'hash'|'changed', 'end'|'sign-out', string, int}> */
    public static function instants(): iterable
    {
        yield 'staff end all sessions right after the write' => ['changed', 'end', 'ended', 3];

        yield 'the browser signs out while its new password is hashed' => ['hash', 'sign-out', 'signed out 204', 2];

        yield 'the browser signs out right after the write' => ['changed', 'sign-out', 'signed out 204', 2];
    }

    /**
     * @param 'hash'|'changed' $gate    where the change stops: under the customer lock before the write, or after it
     * @param 'end'|'sign-out' $between what the second process does meanwhile
     */
    #[DataProvider('instants')]
    public function testASessionOfAChangeOnItsWayEndsWithWhatHappenedMeanwhile(string $gate, string $between, string $outcome, int $version): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $before = $this->rows($shared);
        self::assertSame(0, $before['customer'], 'The test database holds no committed customer.');
        self::assertSame(0, $before['settings'], 'The test database holds no committed settings row.');
        $files = new Filesystem();
        $dir = self::getContainer()->getParameter('kernel.project_dir') . '/var/customer-change-race-' . bin2hex(random_bytes(6));
        $files->mkdir($dir, 0o700);
        $files->dumpFile($dir . '/gate', $gate);
        $files->dumpFile($dir . '/customer', self::CUSTOMER . ' ' . self::PERSON);
        $at = '2031-03-01 10:00:00';
        $this->commitSettings($shared, 50);
        $shared->insert('module_state', ['module_id' => 'customer_account', 'active' => true, 'updated_at' => $at], ['active' => ParameterType::BOOLEAN]);
        $shared->insert('customer', ['id' => self::CUSTOMER, 'kind' => 'person', 'source' => 'customer', 'status' => 'active', 'trashed_at' => null, 'revision' => 1, 'created_at' => $at, 'updated_at' => $at]);
        $issued = $shared->fetchOne("SELECT issued FROM customer_number WHERE origin = 'record' AND owner_id = ?", [self::CUSTOMER]);
        $shared->insert('customer_person', ['id' => self::PERSON, 'customer_id' => self::CUSTOMER, 'email' => 'racing@example.org', 'first_name' => 'Rita', 'last_name' => 'Racing', 'locale' => 'en', 'profile_source' => 'customer', 'created_at' => $at, 'updated_at' => $at]);
        $shared->update('customer', ['main_person_id' => self::PERSON], ['id' => self::CUSTOMER]);
        // The format of the test hasher the processes use.
        $shared->insert('customer_account', ['id' => self::ACCOUNT, 'person_id' => self::PERSON, 'password_hash' => 'hash-of:customer horse battery staple', 'status' => 'active', 'security_version' => 1, 'version' => 1, 'created_at' => $at]);
        $change = $this->actor('change', $dir);

        try {
            $change->start();
            $this->awaitGate($change, $dir . '/reached');
            $other = $this->actor($between, $dir);
            $other->run();
            self::assertSame([0, $outcome], [$other->getExitCode(), $other->getOutput()], $other->getErrorOutput());
            $files->touch($dir . '/go');
            $change->wait();
            self::assertSame(0, $change->getExitCode(), $change->getErrorOutput() . $change->getOutput());

            self::assertSame('204 401', $change->getOutput(), 'The change counts, and the browser that made it is not signed in afterwards.');
            self::assertSame($version, (int) $shared->fetchOne('SELECT security_version FROM customer_account WHERE id = ?', [self::ACCOUNT]));
            self::assertSame('hash-of:a new sentence for the race to keep', $shared->fetchOne('SELECT password_hash FROM customer_account WHERE id = ?', [self::ACCOUNT]));
            self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [self::ACCOUNT]), 'No device of the account is left.');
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

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    private function actor(string $role, string $dir): Process
    {
        $projectDir = \dirname(__DIR__, 3);

        return new Process([\PHP_BINARY, $projectDir . '/tests/Support/customer-change-race.php', $role, $dir], $projectDir, timeout: 180);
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
