<?php

declare(strict_types=1);

namespace App\Tests\Integration\CustomerAccount;

use App\Core\CustomerAccount\Application\UnknownRegistration;
use App\Core\Customers\Application\Person\OwnProfile;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Domain\LinkPurpose;
use App\Tests\Support\CommittedSettings;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Types\Types;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\DoctrineDbalStore;
use Symfony\Component\Process\Process;

/**
 * A registration under load (#2512; plan 31, 8.1, R-31-36, R-31-50 to R-31-52): PHP processes with their own database
 * connections, like php-fpm workers or hosts, act on one address.
 *
 * The races start at the same instant and prove the outcome: whoever comes first, there is one customer, one account and
 * one pending registration at most. The unique indexes and the compare and set of the database are enough for that, so
 * these tests stay green without the locks. The locks themselves are proven by testRegisterAndConfirmWaitForTheLockOfTheAddress,
 * where another connection holds the lock, and by RegistrationLockOrderTest.
 *
 * The rows are committed outside the test transaction and removed afterwards. CI runs this on SQLite, MariaDB and
 * PostgreSQL.
 */
#[Group('serial')]
final class RegistrationConcurrencyTest extends KernelTestCase
{
    use CommittedSettings;

    private const string ADDRESS = 'parallel@example.org';

    private const string REGISTRATION = '01890000-0000-7000-8000-0000000eee21';

    private const string GUEST = '01890000-0000-7000-8000-0000000eee22';

    private const string PERSON = '01890000-0000-7000-8000-00000000c9e5';

    public function testSimultaneousRequestsForOneAddressLeaveOneRegistrationAndOneMail(): void
    {
        $shared = $this->shared();

        try {
            // Three of four pass the window of the address; the answer never tells which one sent the mail.
            $results = $this->hammer([['register', 'Parallel@Example.org'], ['register', self::ADDRESS], ['register', 'PARALLEL@example.org']]);
            self::assertSame(['done', 'done', 'done'], $results);
            self::assertEquals([[self::ADDRESS, 'pending', 1]], $shared->fetchAllNumeric('SELECT email, status, generation FROM customer_registration'));
            self::assertSame(1, (int) $shared->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        } finally {
            $this->cleanUp($shared);
        }
    }

    public function testParallelRedemptionsCreateOneCustomerWithOneAccount(): void
    {
        $shared = $this->shared();
        $token = $this->commitRegistration($shared);

        try {
            self::assertSame(['done', 'refused link_invalid', 'refused link_invalid', 'refused link_invalid'], $this->hammer(array_fill(0, 4, ['confirm', $token])), 'Every loser gets the 410, never 429 or 503.');
            $this->assertOneAccount($shared);
        } finally {
            $this->cleanUp($shared);
        }
    }

    /** Staff add the same person at that instant: before the redemption or never. */
    public function testARedemptionRacingStaffWhoAddTheCustomerEndsWithOneCustomer(): void
    {
        $shared = $this->shared();
        $token = $this->commitRegistration($shared);

        try {
            self::assertContains($this->hammer([['confirm', $token], ['create', self::ADDRESS]]), [['done', 'done'], ['done', 'refused customer_exists']]);
            $this->assertOneAccount($shared);
        } finally {
            $this->cleanUp($shared);
        }
    }

    /** The guest goes to the trash at that instant: no account for a customer who already lies there (R-31-50). */
    public function testARedemptionRacingTheTrashOfTheGuestNeverOpensAnAccountInTheTrash(): void
    {
        $shared = $this->shared();
        $token = $this->commitRegistration($shared);
        $shared->insert('customer', ['id' => self::GUEST, 'kind' => 'person', 'source' => 'staff', 'status' => 'active', 'revision' => 1, 'created_at' => '2031-03-04 09:00:00', 'updated_at' => '2031-03-04 09:00:00']);
        $shared->insert('customer_person', ['id' => self::PERSON, 'customer_id' => self::GUEST, 'email' => self::ADDRESS, 'locale' => 'en', 'profile_source' => 'staff', 'created_at' => '2031-03-04 09:00:00', 'updated_at' => '2031-03-04 09:00:00']);
        $shared->update('customer', ['main_person_id' => self::PERSON], ['id' => self::GUEST]);

        try {
            $results = $this->hammer([['confirm', $token], ['trash', self::GUEST]]);
            $state = [$shared->fetchOne('SELECT status FROM customer'), (int) $shared->fetchOne('SELECT COUNT(*) FROM customer_account'), (int) $shared->fetchOne('SELECT COUNT(*) FROM customer_registration')];

            if (['done', 'refused link_invalid'] === $results) {
                self::assertSame(['trash', 0, 1], $state, 'The trash came first, and the redemption changed nothing.');
            } else {
                self::assertSame(['done', 'refused version_conflict'], $results, 'The redemption came first and raised the revision staff had read.');
                self::assertSame(['active', 1, 0], $state);
            }
        } finally {
            $this->cleanUp($shared);
        }
    }

    public function testARedemptionRacingTheTrashOfTheRegistrationHasOneWinner(): void
    {
        $shared = $this->shared();
        $token = $this->commitRegistration($shared);

        try {
            $results = $this->hammer([['confirm', $token], ['trash-registration', self::REGISTRATION]]);
            $accounts = (int) $shared->fetchOne('SELECT COUNT(*) FROM customer_account');
            $registration = $shared->fetchOne('SELECT status FROM customer_registration');

            if (0 === $accounts) {
                self::assertSame([['done', 'refused link_invalid'], 'trash'], [$results, $registration]);
            } else {
                self::assertSame([[UnknownRegistration::class, 'done'], false], [$results, $registration], 'The registration was redeemed, so there is nothing to move.');
            }
        } finally {
            $this->cleanUp($shared);
        }
    }

    /**
     * Another connection holds the lock of the address, as a redemption or staff on another host do. Both steps have
     * begun and wait. Whatever the holder changes meanwhile, they see: the decision is made under the lock.
     */
    public function testRegisterAndConfirmWaitForTheLockOfTheAddress(): void
    {
        $shared = $this->shared();
        $token = $this->commitRegistration($shared);
        $lock = new LockFactory(new DoctrineDbalStore($shared))->createLock(self::getContainer()->get(OwnProfile::class)->addressLockKey(self::ADDRESS));

        try {
            self::assertTrue($lock->acquire());
            $processes = [$this->start('confirm', $token, 0), $this->start('register', self::ADDRESS, 0)];
            // Before the lock each spends its windows: the client and the address of the request, the client of the link.
            $windows = static fn (): int => (int) $shared->fetchOne('SELECT COUNT(*) FROM rate_limit_states');

            for ($i = 0; $i < 600 && $windows() < 3; ++$i) {
                usleep(100_000);
            }
            // More than the password hash of the redemption and both writes take.
            sleep(3);
            self::assertSame([true, true], array_map(static fn (Process $process): bool => $process->isRunning(), $processes), 'Both wait for the lock.');
            self::assertSame(3, $windows(), 'The mail windows are asked under the lock.');
            self::assertEquals([[1, 'pending']], $shared->fetchAllNumeric('SELECT generation, status FROM customer_registration'));
            self::assertSame([0, 0], [(int) $shared->fetchOne('SELECT COUNT(*) FROM customer'), (int) $shared->fetchOne('SELECT COUNT(*) FROM mail_intent')]);

            $shared->update('customer_registration', ['status' => 'trash', 'generation' => 2, 'pending_email' => null, 'token_hash' => null, 'expires_at' => null], ['id' => self::REGISTRATION]);
            $lock->release();
            self::assertSame(['refused link_invalid', 'done'], array_map($this->answer(...), $processes));
            self::assertEquals([[2, 'trash']], $shared->fetchAllNumeric('SELECT generation, status FROM customer_registration'), 'Neither used what it had read before.');
            self::assertSame(['account-closed'], $shared->fetchFirstColumn('SELECT occasion FROM mail_intent'));
        } finally {
            foreach ($processes ?? [] as $process) {
                $process->stop(0);
            }
            $this->cleanUp($shared);
        }
    }

    private function shared(): Connection
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame([0, 0], [(int) $shared->fetchOne('SELECT COUNT(*) FROM customer'), (int) $shared->fetchOne('SELECT COUNT(*) FROM customer_registration')], 'The test database holds no committed customer.');
        $this->commitSettings($shared, 30);
        $shared->insert('module_settings', ['module' => 'customers', 'setting_key' => 'registration', 'setting_value' => 'open', 'version' => 1, 'updated_at' => '2031-03-04 09:00:00'], ['setting_value' => Types::JSON]);

        return $shared;
    }

    /** @return string the raw token of the link */
    private function commitRegistration(Connection $shared): string
    {
        $token = self::getContainer()->get(LinkTokens::class)->issue(LinkPurpose::Confirm, new \DateTimeImmutable('2031-03-04 10:00:00'));
        $shared->insert('customer_registration', ['id' => self::REGISTRATION, 'email' => self::ADDRESS, 'pending_email' => self::ADDRESS, 'first_name' => 'Rita', 'last_name' => null, 'locale' => 'en', 'status' => 'pending', 'generation' => 1, 'token_hash' => $token->hash, 'expires_at' => '2031-03-06 09:00:00', 'pending_since' => '2031-03-04 09:00:00', 'created_at' => '2031-03-04 09:00:00']);

        return $token->raw;
    }

    private function assertOneAccount(Connection $shared): void
    {
        self::assertSame([[self::ADDRESS, 'active']], $shared->fetchAllNumeric('SELECT p.email, a.status FROM customer_person p JOIN customer_account a ON a.person_id = p.id'));
        self::assertSame([1, 1, 0], [(int) $shared->fetchOne('SELECT COUNT(*) FROM customer'), (int) $shared->fetchOne('SELECT COUNT(*) FROM customer_person'), (int) $shared->fetchOne('SELECT COUNT(*) FROM customer_registration')]);
        self::assertStringStartsWith('$argon2id$', (string) $shared->fetchOne('SELECT password_hash FROM customer_account'));
    }

    private function cleanUp(Connection $shared): void
    {
        foreach (['customer_registration', 'customer_account', 'customer_person', 'customer', 'rate_limit_states', 'lock_keys', 'mail_event', 'mail_intent', 'messenger_messages', 'module_settings', 'settings'] as $table) {
            $shared->executeStatement('DELETE FROM ' . $table);
        }
        // The private record of a notice; other race tests keep rows of their own there.
        $shared->executeStatement("DELETE FROM reset_mail_record WHERE entry = 'signup'");
    }

    /**
     * @param list<array{string, string}> $commands
     *
     * @return list<string> the sorted results of all processes
     */
    private function hammer(array $commands): array
    {
        $start = microtime(true) + 3;
        $processes = array_map(fn (array $command): Process => $this->start($command[0], $command[1], $start), $commands);
        $results = array_map($this->answer(...), $processes);
        sort($results);

        return $results;
    }

    private function start(string $mode, string $subject, float $start): Process
    {
        $projectDir = \dirname(__DIR__, 3);
        $process = new Process([\PHP_BINARY, $projectDir . '/tests/Support/registration-hammer.php', $mode, $subject, (string) $start], $projectDir, timeout: 120);
        $process->start();

        return $process;
    }

    private function answer(Process $process): string
    {
        $process->wait();
        self::assertSame(0, $process->getExitCode(), $process->getErrorOutput() . $process->getOutput());

        return $process->getOutput();
    }
}
