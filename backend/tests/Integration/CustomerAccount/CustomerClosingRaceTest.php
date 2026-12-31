<?php

declare(strict_types=1);

namespace App\Tests\Integration\CustomerAccount;

use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AllTables;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerLinks;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\StaffAccounts;
use DAMA\DoctrineTestBundle\PHPUnit\SkipDatabaseRollback;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Process\Process;

/**
 * Closing against staff and against the erasure (#2511, R-31-101, R-31-60), and a request that the firewall let in against
 * the end of its session (R-31-57, R-31-58): two processes with a database connection of their own. The first stops for a
 * second inside its transaction, and only then the second starts its work. Whatever the order, a closed customer keeps
 * no address of their own, only the one staff entered and did not share, an erased one leaves nothing and an ended session
 * gets nothing. The rows are committed and removed.
 */
#[Group('serial')]
final class CustomerClosingRaceTest extends KernelTestCase
{
    use AllTables;
    use CustomerAccounts;
    use CustomerLinks;
    use CustomerRegistrations;
    use StaffAccounts;

    private const string EMAIL = 'closing-race@example.org';

    /** The member of staff who exports. */
    private const string MEMBER = 'member-race@example.org';

    /** What the seed, the area and the two processes write, in the order of the foreign keys. */
    private const array TOUCHED = ['app_user', 'invitation', 'customer_account', 'customer_person', 'customer_address', 'customer', 'mail_event', 'mail_intent', 'messenger_messages', 'lock_keys', 'rate_limit_states', 'module_state', 'module_settings', 'settings'];

    /** @return iterable<string, array{0: array{string, string}, 1: string, 2: array{string, string}, 3: ?string, 4?: list<string>}> the first with its stop, the second, both results, the state of the customer, who entered the addresses that are left */
    public static function races(): iterable
    {
        $closing = '~^UPDATE customer SET .*status~';

        yield 'staff add an address while the customer closes' => [['close', $closing], 'address', ['done', 'unknown'], 'trash'];

        yield 'the customer closes while staff add an address' => [['address', '~^INSERT INTO customer_address~'], 'close', ['done', 'done'], 'trash', ['staff']];

        yield 'the customer closes while they add an address in another browser' => [['own-address', '~^INSERT INTO customer_address~'], 'close', ['done', 'done'], 'trash'];

        yield 'the erasure comes while the customer closes' => [['close', $closing], 'erase', ['done', 'done'], null];

        yield 'the customer closes while the erasure runs' => [['erase', '~^DELETE FROM customer WHERE~'], 'close', ['done', 'refused validation'], null];
    }

    /**
     * @param array{string, string} $first
     * @param array{string, string} $results
     * @param list<string>          $left
     */
    #[DataProvider('races')]
    #[SkipDatabaseRollback]
    public function testNothingIsLeftOfAClosedOrErasedCustomer(array $first, string $second, array $results, ?string $state, array $left = []): void
    {
        $this->race($first, $second, $results, static function (Connection $db) use ($state, $left): void {
            self::assertSame(null === $state ? [] : [$state], $db->fetchFirstColumn('SELECT status FROM customer'));
            self::assertSame($left, $db->fetchFirstColumn('SELECT source FROM customer_address'));
            self::assertSame(null === $state ? 0 : 1, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_account'));
            $mails = $db->fetchFirstColumn('SELECT address FROM mail_intent');

            if (null === $state) {
                self::assertSame([], array_filter($mails, static fn (mixed $address): bool => str_contains((string) $address, '@')), 'No mail names an erased customer.');
            } else {
                self::assertSame([self::EMAIL], $mails, 'One confirmation.');
            }
        });
    }

    /** @return iterable<string, array{array{string, string}, string, array{string, string}}> the first with its stop, the second, both results */
    public static function endings(): iterable
    {
        $deactivation = ['deactivate', '~^UPDATE customer_account SET .*status~'];

        yield 'an export while staff deactivate the account' => [$deactivation, 'export', ['done', 'refused sign_in_required']];

        yield 'an export while the customer confirms a new address' => [['move', '~^UPDATE customer_person SET .*email~'], 'export', ['done', 'refused sign_in_required']];

        yield 'an export that came first is whole' => [['export', '~ FROM customer_registration ~'], 'deactivate', ['done', 'done']];

        yield 'a closing while staff deactivate the account' => [$deactivation, 'close', ['done', 'refused validation']];

        yield 'a comment while staff deactivate the account' => [$deactivation, 'comment', ['done', 'signed out']];
    }

    /**
     * The second process begins behind the firewall: its session was good when the request came in.
     *
     * @param array{string, string} $first
     * @param array{string, string} $results
     */
    #[DataProvider('endings')]
    #[SkipDatabaseRollback]
    public function testARequestOnItsWayGetsNothingOnceItsSessionEnded(array $first, string $second, array $results): void
    {
        $this->race($first, $second, $results, static function (Connection $db): void {
            self::assertSame(['active'], $db->fetchFirstColumn('SELECT status FROM customer'), 'Nobody closed the account.');
            self::assertSame(['2'], array_map(strval(...), $db->fetchFirstColumn('SELECT security_version FROM customer_account')), 'The session ended.');
        });
    }

    /** A person of a company closes the account while a change of the company waits. Person and company stay, the right does not. */
    #[SkipDatabaseRollback]
    public function testNobodyRenamesTheCompanyWithAnAccountThatWasClosed(): void
    {
        $this->race(['close', '~^DELETE FROM customer_account~'], 'details', ['done', 'refused sign_in_required'], static function (Connection $db): void {
            self::assertSame([['active', 'Beside Ltd']], $db->fetchAllNumeric('SELECT status, company_name FROM customer'));
            self::assertSame([0, 2], [(int) $db->fetchOne('SELECT COUNT(*) FROM customer_account'), (int) $db->fetchOne('SELECT COUNT(*) FROM customer_person')]);
        }, company: true);
    }

    /** The console looked the address up, and it moves before the console has the customer: nobody gets the password. */
    #[SkipDatabaseRollback]
    public function testTheConsoleGivesNoPasswordToAnAddressThatMoved(): void
    {
        $this->race(['move', '~^UPDATE customer_person SET .*email~'], 'grant', ['done', 'unknown'], static function (Connection $db): void {
            self::assertSame(['moved-' . self::EMAIL], $db->fetchFirstColumn('SELECT email FROM customer_person'));
            self::assertSame(['2'], array_map(strval(...), $db->fetchFirstColumn('SELECT security_version FROM customer_account')), 'The move raised it, and nothing else.');
        });
    }

    /**
     * The file of staff holds everything about the customer. The export passed the check of its right and waits for the
     * customer, while an administrator deactivates the account that asked.
     */
    #[SkipDatabaseRollback]
    public function testAStaffExportOnItsWayGetsNothingOnceTheAccountEnded(): void
    {
        $this->race(['dismiss', '~^UPDATE app_user SET .*status~'], 'staff-export', ['done', 'signed out'], static function (Connection $db): void {
            self::assertSame('deactivated', $db->fetchOne('SELECT status FROM app_user WHERE email = ?', [self::MEMBER]));
        });
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /**
     * @param array{string, string}      $first   the work and the statement it stops at
     * @param array{string, string}      $results
     * @param \Closure(Connection): void $after
     */
    private function race(array $first, string $second, array $results, \Closure $after, bool $company = false): void
    {
        self::bootKernel();
        $db = self::getContainer()->get(Connection::class);
        $before = $this->counts($db);
        self::assertSame([0, 0], [$before['customer'], $before['mail_intent']], 'The test database holds no committed customer and no mail.');

        $signal = sys_get_temp_dir() . '/customer-race-' . bin2hex(random_bytes(6));

        try {
            self::getContainer()->get(SettingsSeeder::class)->seed();
            self::customerAreaOn();
            $ids = self::customerWith(self::EMAIL);
            $issued = $db->fetchOne("SELECT issued FROM customer_number WHERE origin = 'record' AND owner_id = ?", [$ids['customer']]);

            if ($company) {
                self::personBeside($ids['customer'], 'colleague-race@example.org');
            }
            $token = 'move' === $first[0] ? self::linkOf((string) $ids['account'], LinkPurpose::EmailChange, newEmail: 'moved-' . self::EMAIL) : '';

            if ('dismiss' === $first[0]) {
                $token = self::staff('administrator-race@example.org');
                $ids['account'] = self::staff(self::MEMBER);
            }
            $processes = [
                $this->process($first[0], $ids, $signal, $first[1], $token),
                $this->process($second, $ids, $signal),
            ];
            $answers = [];

            foreach ($processes as $process) {
                $process->wait();
                $answers[] = $process->getOutput() . $process->getErrorOutput();
            }
            self::assertSame($results, $answers);
            $after($db);
        } finally {
            new Filesystem()->remove($signal);
            $db->executeStatement('UPDATE customer SET default_billing_address_id = NULL, default_shipping_address_id = NULL, main_person_id = NULL');

            $db->executeStatement('DELETE FROM mail_event WHERE intent_id IN (SELECT id FROM mail_intent)');

            foreach (self::TOUCHED as $table) {
                // Rows that another class left are none of this one's business, and the count below shows its own.
                if (0 === $before[$table]) {
                    $db->executeStatement('DELETE FROM ' . $table);
                }
            }

            // Remove only this fixture's reservation, after the deletion trigger retired it.
            if (is_string($issued ?? null)) {
                $db->executeStatement('DELETE FROM customer_number WHERE issued = ? AND origin IS NULL AND owner_id IS NULL', [$issued]);
            }
        }
        self::assertSame($before, $this->counts($db), 'Every committed row is gone again.');
    }

    /** @param array{customer: string, person: string, account: ?string} $ids */
    private function process(string $work, array $ids, string $signal, string $stopAt = '', #[\SensitiveParameter] string $token = ''): Process
    {
        $projectDir = \dirname(__DIR__, 3);
        $process = new Process([\PHP_BINARY, $projectDir . '/tests/Support/customer-race.php', $work, $ids['customer'], (string) $ids['account'], $signal, $stopAt, $token, $ids['person']], $projectDir, timeout: 120);
        $process->start();

        return $process;
    }

    /** @return array<string, int> rows by table */
    private function counts(Connection $db): array
    {
        $counts = [];

        foreach (self::allTables($db) as $table) {
            $counts[$table] = (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $db->quoteSingleIdentifier($table));
        }
        ksort($counts);

        return $counts;
    }
}
