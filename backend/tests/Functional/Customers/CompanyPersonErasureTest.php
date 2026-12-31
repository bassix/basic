<?php

declare(strict_types=1);

namespace App\Tests\Functional\Customers;

use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Tests\Support\AllTables;
use App\Tests\Support\CarryOver;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\ParameterType;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Security\Http\Authenticator\Token\PostAuthenticationToken;

/**
 * One person of a company is erased and nobody else (AK-31-33; plan 31, R-31-112, R-31-126, R-31-128, R-31-129): by staff, by
 * the replay after an older backup, and by the import of an older record file. Every row of every table is compared, so a
 * statement that asks for the customer where it means the person fails here.
 */
#[Group('critical')]
final class CompanyPersonErasureTest extends KernelTestCase
{
    use AllTables;
    use CarryOver;
    use StaffAccounts;

    private const string COMPANY = '0190aaaa-0000-7000-8000-00000000c0c0';

    /** In every personal text of each of the two, and in every text of the company. */
    private const string GOES = 'goescanary';

    private const string STAYS = 'stayscanary';

    private const string OFFICE = 'officecanary';

    /** An address of the company with the one who goes as recipient (#3050). */
    private const string RECIPIENT = '0190aaaa-0000-7000-8000-00000000addd';

    /** Another one, whose name differs by an accent alone. */
    private const string ACCENT = '0190aaaa-0000-7000-8000-00000000addf';

    private const string ACCENTED = 'Gōescanary';

    /** By canary: person, account. */
    private const array IDS = [
        self::GOES  => ['0190aaaa-0000-7000-8000-00000000b0a1', '0190aaaa-0000-7000-8000-00000000a0a1'],
        self::STAYS => ['0190aaaa-0000-7000-8000-00000000b0a2', '0190aaaa-0000-7000-8000-00000000a0a2'],
    ];

    /** @return iterable<string, array{string, bool}> how the person is erased, and whether they are the main person */
    public static function ways(): iterable
    {
        foreach (['staff', 'replay', 'import'] as $way) {
            yield $way . ', the main person' => [$way, true];

            yield $way . ', the second person' => [$way, false];
        }
    }

    #[DataProvider('ways')]
    public function testOnlyTheOnePersonGoes(string $way, bool $main): void
    {
        $this->empty();
        $this->seedTarget();
        $staff = self::staff('operator@example.org');
        $this->plant($main);
        $before = $this->rowsOf([self::STAYS, self::OFFICE, self::COMPANY, ...self::IDS[self::STAYS]]);
        $company = $this->company();
        self::assertSame([], array_diff(['customer_account', 'customer_address', 'customer_contact', 'customer_person', 'customer_registration', 'customer_session', 'invitation', 'mail_intent', 'mail_suppression', 'post_comment', 'remember_device', 'reset_mail_record'], array_keys($before)), 'Something of the other one is planted everywhere.');
        $ledger = self::getContainer()->get(FilesystemAccountErasureLedger::class);
        $path = $this->root . '/mail/account-erasures.jsonl';
        [$person] = self::IDS[self::GOES];

        if ('staff' === $way) {
            $registration = self::db()->fetchOne('SELECT id FROM customer_registration WHERE email = ?', [self::GOES . '@example.org']);
            self::getContainer()->get(ManagePeople::class)->erasePerson($staff, self::COMPANY, $person, 4);
            self::assertSame([$person, $registration], $ledger->idsFrom($path), 'The ledger names the person and their registration (R-31-99) and nobody else.');
        } elseif ('replay' === $way) {
            $ledger->record($person, new \DateTimeImmutable('2031-03-02 10:00:00'));
            $lines = (string) file_get_contents($path);
            self::assertSame(1, self::getContainer()->get(ReplayAccountErasures::class)($path));
            self::assertStringEqualsFile($path, $lines, 'A replay reads the ledger and writes no line, not for the registration either.');
        } else {
            $file = (string) $this->export(['waiting-mail'])->path;
            $ledger->record($person, new \DateTimeImmutable('2031-03-02 10:00:00'));
            $this->rebuild();

            // Sign-ins, devices, links and registrations never travel, so they are neither here nor compared.
            foreach (['customer_session', 'customer_registration', 'invitation', 'remember_device'] as $table) {
                self::db()->executeStatement('DELETE FROM ' . $table);
                unset($before[$table]);
            }
            $import = $this->import($file);
            self::assertSame([1, []], [$import->forgotten, $import->failedReplays]);
        }

        self::assertSame([], array_keys($this->rowsOf([self::GOES, ...self::IDS[self::GOES]])), 'Nothing of the erased person is left.');
        self::assertEquals($before, $this->rowsOf([self::STAYS, self::OFFICE, self::COMPANY, ...self::IDS[self::STAYS]]));
        $address = json_decode((string) self::db()->fetchOne('SELECT postal FROM customer_address WHERE id = ?', [self::RECIPIENT]), true, flags: \JSON_THROW_ON_ERROR);
        self::assertSame(['', '', self::OFFICE . ' Ltd', 'Kept street'], [$address['firstName'], $address['lastName'], $address['company'], $address['street']]);
        $other = json_decode((string) self::db()->fetchOne('SELECT postal FROM customer_address WHERE id = ?', [self::ACCENT]), true, flags: \JSON_THROW_ON_ERROR);
        self::assertSame([self::ACCENTED, '', 'Other street'], [$other['firstName'], $other['company'] ?? '', $other['street']], 'An accent makes another name.');
        $after = $this->company();
        self::assertSame(self::IDS[self::STAYS][0], $after['main_person_id']);
        self::assertSame(5, (int) $after['revision']);
        $kept = $this->rowsOf(self::IDS[self::STAYS]);

        try {
            self::getContainer()->get(ManagePeople::class)->edit($staff, self::COMPANY, ['version' => 4, 'mainPerson' => ['firstName' => 'Meant for the other']]);
            self::fail('A change that read the company with this person is refused (R-31-123).');
        } catch (Rejected $refused) {
            self::assertSame(Rejection::VersionConflict, $refused->reason);
        }
        self::assertEquals($kept, $this->rowsOf(self::IDS[self::STAYS]));
        $moving = ['main_person_id' => true, 'revision' => true, 'updated_at' => true];
        self::assertSame(array_diff_key($company, $moving), array_diff_key($after, $moving));
        self::assertSame([['Kept text of ' . self::STAYS, self::STAYS], ['Kept text of one', 'Former customer']], self::db()->fetchAllNumeric('SELECT message, author_name FROM post_comment ORDER BY message DESC'));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    private function prepare(ContainerInterface $container): void
    {
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
    }

    /** A company with its book and its own contact details, and two persons who have the same of everything. */
    private function plant(bool $main): void
    {
        $db = self::db();
        [$person, $account] = self::IDS[$main ? self::GOES : self::STAYS];
        self::customerSample(($main ? self::GOES : self::STAYS) . '@example.org', person: ['id' => $person, 'first_name' => $main ? self::GOES : self::STAYS, 'last_name' => null, 'created_at' => '2031-01-01 10:00:00'], customer: ['id' => self::COMPANY, 'kind' => 'company', 'company_name' => self::OFFICE . ' Ltd', 'vat_id' => 'DE123456789', 'revision' => 4]);
        [$second] = self::IDS[$main ? self::STAYS : self::GOES];
        self::sample($db, 'customer_person', ['id' => $second, 'customer_id' => self::COMPANY, 'email' => ($main ? self::STAYS : self::GOES) . '@example.org', 'first_name' => $main ? self::STAYS : self::GOES, 'last_name' => null, 'locale' => 'en', 'profile_source' => 'staff', 'created_at' => '2031-02-01 10:00:00']);
        $address = self::sample($db, 'customer_address', ['customer_id' => self::COMPANY, 'source' => 'staff', 'postal' => '{"company":"' . self::OFFICE . '","street":"1","city":"1","country":"DE"}'])['id'];
        self::sample($db, 'customer_address', ['id' => self::RECIPIENT, 'customer_id' => self::COMPANY, 'source' => 'staff', 'postal' => '{"firstName":"' . ucfirst(self::GOES) . '","street":"Kept street","city":"1","country":"DE"}']);
        self::sample($db, 'customer_address', ['id' => self::ACCENT, 'customer_id' => self::COMPANY, 'source' => 'staff', 'postal' => json_encode(['firstName' => self::ACCENTED, 'street' => 'Other street', 'city' => '1', 'country' => 'DE'], \JSON_THROW_ON_ERROR)]);
        $db->update('customer', ['default_billing_address_id' => $address], ['id' => self::COMPANY]);
        self::sample($db, 'customer_contact', ['customer_id' => self::COMPANY, 'person_id' => null, 'kind' => 'email', 'value' => self::OFFICE . '@example.org', 'label' => self::OFFICE]);
        self::sample($db, 'mail_suppression', ['address' => self::OFFICE . '@example.org', 'lifted_at' => null]);

        foreach (self::IDS as $canary => [$person, $account]) {
            $mail = $canary . '@example.org';
            self::sample($db, 'customer_contact', ['customer_id' => self::COMPANY, 'person_id' => $person, 'kind' => 'phone', 'value' => $canary, 'label' => null]);
            self::sample($db, 'customer_account', ['id' => $account, 'person_id' => $person, 'status' => 'active']);
            self::sample($db, 'customer_registration', ['email' => $mail, 'pending_email' => null, 'first_name' => $canary, 'last_name' => null, 'locale' => 'en', 'status' => 'pending']);
            self::sample($db, 'remember_device', ['user_id' => $account, 'entry' => 'account', 'label' => $canary]);
            self::sample($db, 'invitation', ['user_id' => $account, 'entry' => 'account', 'purpose' => 'email-change', 'new_email' => 'wished-' . $mail]);
            $token = new PostAuthenticationToken(CustomerUser::of(new CustomerAccount($account, new PersonId($person), new CustomerId(self::COMPANY), 1, true, null)), 'customer', []);
            $db->insert('customer_session', ['sess_id' => 'session-of-' . $canary, 'sess_data' => '_sf2_attributes|' . serialize(['_security_customer' => serialize($token)]), 'sess_lifetime' => 43200, 'sess_time' => 1930212000], ['sess_data' => ParameterType::LARGE_OBJECT]);
            self::sample($db, 'post_comment', ['author_kind' => 'customer', 'account_id' => $person, 'author_name' => $canary, 'author_email' => null, 'message' => 'Kept text of ' . (self::GOES === $canary ? 'one' : $canary), 'locale' => 'en', 'status' => 'approved', 'parent_id' => null]);
            self::sample($db, 'mail_suppression', ['address' => $mail, 'lifted_at' => null]);

            foreach (['account-password-changed' => $account, 'account-closed' => $person, 'account-exists' => null] as $occasion => $owner) {
                $intent = self::sample($db, 'mail_intent', ['occasion' => $occasion, 'address' => $mail, 'account_owner_id' => $owner, 'recipient_name' => $canary, 'subject' => $canary, 'payload' => null, 'status' => 'accepted', 'snapshot_path' => null]);

                if (null === $owner) {
                    self::sample($db, 'reset_mail_record', ['id' => $intent['record_id'], 'user_id' => $account, 'entry' => 'account']);
                }
            }
        }
    }

    /**
     * Every row that holds one of these texts, without the owner of an emptied mail: Mail keeps that id for its budgets. The
     * row of the company and the address of the one who goes are compared for themselves, because that person changes them.
     *
     * @param list<string> $needles
     *
     * @return array<string, list<array<string, string>>> by table
     */
    private function rowsOf(array $needles): array
    {
        $found = [];
        $pattern = '~' . implode('|', $needles) . '~i';
        $goes = '~' . implode('|', [self::GOES, ...self::IDS[self::GOES]]) . '~i';

        foreach (array_diff(self::allTables(self::db()), ['customer']) as $table) {
            foreach (self::db()->iterateAssociative('SELECT * FROM ' . self::db()->quoteSingleIdentifier($table)) as $row) {
                $row = array_map(static fn (mixed $value): string => \is_resource($value) ? (string) stream_get_contents($value) : (string) $value, $row);
                $text = implode("\n", 'mail_intent' === $table && str_starts_with($row['address'], 'anonymized:') ? array_diff_key($row, ['account_owner_id' => true]) : $row);

                if ('customer_address' === $table && self::RECIPIENT === $row['id'] && !\in_array(self::GOES, $needles, true)) {
                    continue;
                }

                // What names the one who goes and the company, for example the contact detail, is theirs.
                if (1 === preg_match($pattern, $text) && (\in_array(self::GOES, $needles, true) || 1 !== preg_match($goes, $text))) {
                    $found[$table][] = $row;
                }
            }

            if (isset($found[$table])) {
                usort($found[$table], static fn (array $a, array $b): int => implode("\n", $a) <=> implode("\n", $b));
            }
        }
        ksort($found);

        return $found;
    }

    /** @return array<string, mixed> */
    private function company(): array
    {
        $row = self::db()->fetchAssociative('SELECT * FROM customer WHERE id = ?', [self::COMPANY]);
        self::assertIsArray($row);

        return $row;
    }
}
