<?php

declare(strict_types=1);

namespace App\Tests\Functional\Customers;

use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\CustomerAccount\Application\SendCustomerReset;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Application\StaffMails;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Module\ModuleRegistry;
use App\Tests\Support\AllTables;
use App\Tests\Support\CarryOver;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\ParameterType;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Security\Http\Authenticator\Token\PostAuthenticationToken;
use Symfony\Component\Uid\Uuid;

/**
 * An erased customer stays erased (#2511; plan 31, R-31-59, R-31-60, R-31-99, AK-31-27): the deletion with its entry in
 * the real ledger file, the replay after an older backup, and the move of an older record file. The search goes over
 * every column of every table, so a new place that keeps the person fails here.
 */
#[Group('critical')]
final class CustomerErasureReplayTest extends KernelTestCase
{
    use AllTables;
    use CarryOver;
    use CustomerAccounts;
    use StaffAccounts;

    /** In every personal text that is planted; no other row holds it. */
    private const string CANARY = 'erasurecanary';

    private const string CUSTOMER = '0190aaaa-0000-7000-8000-00000000c001';

    private const string PERSON = '0190aaaa-0000-7000-8000-00000000b001';

    private const string ACCOUNT = '0190aaaa-0000-7000-8000-00000000a001';

    /** A registration for the address of the customer; it goes with them under an id of its own (R-31-99). */
    private const string REGISTRATION = '0190aaaa-0000-7000-8000-00000000d001';

    /** Every place that keeps something of a customer. Whoever adds one plants a row in `plant()`. */
    private const array PLACES = [
        'customer.id', 'customer.main_person_id', 'customer_account.id', 'customer_account.person_id', 'customer_address.customer_id', 'customer_address.postal',
        'customer_contact.customer_id', 'customer_contact.label', 'customer_contact.person_id', 'customer_contact.value',
        'customer_number.owner_id', 'customer_person.customer_id', 'customer_person.email', 'customer_person.first_name', 'customer_person.id', 'customer_person.job_function', 'customer_person.last_name',
        'customer_registration.email', 'customer_registration.first_name', 'customer_registration.last_name', 'customer_registration.pending_email',
        'customer_session.sess_data', 'invitation.new_email', 'invitation.user_id', 'mail_delivery_report.address',
        'mail_intent.address', 'mail_intent.payload', 'mail_intent.recipient_name', 'mail_intent.subject',
        'mail_suppression.address', 'password_reset_request.user_id', 'post_comment.account_id',
        'post_comment.author_name', 'remember_device.label', 'remember_device.user_id', 'reset_mail_record.user_id',
    ];

    /** A private customer and a company with one person: the ledger names both, and both lines work (R-31-129). */
    #[TestWith([false])]
    #[TestWith([true])]
    public function testNothingOfTheCustomerIsLeftAfterTheDeletionTheReplayAndTheMove(bool $company): void
    {
        $places = $company ? ['customer.company_name', ...array_slice(self::PLACES, 0, 2), 'customer.vat_id', ...array_slice(self::PLACES, 2)] : self::PLACES;
        $this->empty();
        $this->seedTarget();
        $staff = [self::staff('operator@example.org'), self::staff('editor@example.org', profiles: [Profile::Editorial])];
        $neighbour = self::customerWith('neighbour@example.org');
        $others = fn (): array => [
            self::db()->fetchAllAssociative('SELECT * FROM app_user ORDER BY id'),
            self::db()->fetchAllAssociative('SELECT * FROM customer WHERE id = ?', [$neighbour['customer']]),
            self::db()->fetchAllAssociative('SELECT * FROM customer_person WHERE id = ?', [$neighbour['person']]),
            self::db()->fetchAllAssociative('SELECT * FROM customer_account WHERE id = ?', [$neighbour['account']]),
        ];
        $before = $others();
        $this->plant($company);
        self::assertSame($places, $this->found());
        $number = self::db()->fetchOne("SELECT issued FROM customer_number WHERE origin = 'record' AND owner_id = ?", [self::CUSTOMER]);
        self::assertIsString($number);
        $file = (string) $this->export(['waiting-mail'])->path;

        $this->people()->trash($staff[0], self::CUSTOMER, 1);
        $this->people()->delete($staff[0], self::CUSTOMER, 2);
        self::assertSame([], $this->found(), 'after the deletion');
        self::assertSame($before, $others());
        self::assertSame([self::PERSON, self::CUSTOMER, self::REGISTRATION], $this->ledger()->idsFrom($this->ledgerPath()), 'The ledger names the person, the customer and the registration by id.');
        $ledger = (string) file_get_contents($this->ledgerPath());
        self::assertStringNotContainsStringIgnoringCase(self::CANARY, $ledger);

        // The backup is older than the deletion and brings the customer back, active and signed in.
        $this->plant($company);
        self::assertSame($company ? 2 : 1, $this->replay(), 'A person of a company goes alone, by the line of the person.');
        self::assertSame([], $this->found(), 'after the replay');
        self::assertSame($before, $others());
        self::assertSame(0, $this->replay(), 'A second replay finds nobody.');
        self::assertStringEqualsFile($this->ledgerPath(), $ledger, 'A replay reads the ledger and writes no entry.');

        // The record file is older as well; the new installation has the ledger already (#2601).
        $this->rebuild();

        foreach (['customer_session', 'password_reset_request', 'remember_device', 'mail_delivery_report'] as $table) {
            self::db()->executeStatement('DELETE FROM ' . $table);
        }
        $import = $this->import($file);
        self::assertSame([], $import->failedReplays);
        self::assertSame([], $this->found(), 'after the move');
        self::assertNull(self::db()->fetchOne('SELECT owner_id FROM customer_number WHERE issued = ?', [$number]));
        self::assertSame([$neighbour['customer']], self::db()->fetchFirstColumn('SELECT id FROM customer'));
        self::assertSame([$neighbour['person']], self::db()->fetchFirstColumn('SELECT id FROM customer_person'));
        self::assertSame([$neighbour['account']], self::db()->fetchFirstColumn('SELECT id FROM customer_account'));
    }

    /** @return iterable<string, array{string, bool}> the line of the ledger, and whether the customer is a company */
    public static function lines(): iterable
    {
        yield 'the line of the customer' => [self::CUSTOMER, false];

        yield 'the line of the person' => [self::PERSON, false];

        yield 'the line of a company' => [self::CUSTOMER, true];
    }

    /**
     * The backup holds a registration that the ledger does not name: it goes with the person, and the ledger stays as it is. One
     * person of a company alone is in CompanyPersonErasureTest.
     */
    #[DataProvider('lines')]
    public function testAReplayErasesTheRegistrationsOfTheAddressWithoutAnEntryOfTheirOwn(string $line, bool $company): void
    {
        $this->empty();
        $this->seedTarget();
        $this->ledger()->record($line, new \DateTimeImmutable('2031-03-02 10:00:00'));
        $ledger = (string) file_get_contents($this->ledgerPath());

        foreach (['the backup' => 1, 'the same backup once more' => 1] as $restored => $erased) {
            $this->plant($company);
            self::sample(self::db(), 'reset_mail_record', ['id' => self::sample(self::db(), 'mail_intent', ['occasion' => 'account-exists', 'address' => self::CANARY . '@example.org', 'account_owner_id' => null, 'recipient_name' => self::CANARY, 'status' => 'accepted', 'snapshot_path' => null])['record_id'], 'user_id' => self::REGISTRATION, 'entry' => 'signup']);
            self::assertSame($erased, $this->replay(), $restored);
            self::assertSame([], $this->found(), $restored);
            self::assertSame([], self::db()->fetchFirstColumn('SELECT id FROM customer_registration'), $restored);
            self::assertStringEqualsFile($this->ledgerPath(), $ledger, $restored);
        }
    }

    public function testRestoringAnErasedMainContactKeepsOnlyTheCompanyAndItsOtherPeople(): void
    {
        $this->empty();
        $this->seedTarget();
        $db = self::db();
        ['customer' => $company, 'person' => $main] = self::customerSample('gone@example.org', person: ['job_function' => self::CANARY], customer: ['kind' => 'company', 'company_name' => 'Example Ltd', 'revision' => 1]);

        $next = Uuid::v7()->toRfc4122();

        foreach ([Uuid::v7()->toRfc4122() => '2031-02-02', $next => '2031-02-01'] as $id => $date) {
            self::sample($db, 'customer_person', ['id' => $id, 'customer_id' => $company, 'created_at' => $date . ' 10:00:00', 'email' => null, 'locale' => 'en', 'profile_source' => 'staff', 'job_function' => 'Sales']);
        }

        foreach ([$main, null] as $owner) {
            self::sample($db, 'customer_contact', ['customer_id' => $company, 'person_id' => $owner, 'kind' => 'phone', 'value' => null === $owner ? '12345' : '54321']);
        }
        $file = (string) $this->export()->path;
        $this->ledger()->record($main, new \DateTimeImmutable('2031-03-02 10:00:00'));
        $check = static function () use ($db, $company, $next): void {
            self::assertSame($next, $db->fetchOne('SELECT main_person_id FROM customer WHERE id = ?', [$company]));
            self::assertSame(['Sales', 'Sales'], $db->fetchFirstColumn('SELECT job_function FROM customer_person'));
            self::assertSame(['12345'], $db->fetchFirstColumn('SELECT value FROM customer_contact'));
            self::assertSame('10001', $db->fetchOne("SELECT issued FROM customer_number WHERE origin = 'record' AND owner_id = ?", [$company]));
        };
        self::assertSame(1, $this->replay());
        $check();
        self::assertSame(0, $this->replay());
        $this->rebuild();
        self::assertSame([], $this->import($file)->failedReplays);
        $check();
    }

    public function testEveryIdGoesToEveryArea(): void
    {
        $this->empty();
        $this->seedTarget();
        $deleted = self::staff('gone@example.org');
        $kept = self::staff('kept@example.org');
        ['customer' => $customer, 'person' => $person] = self::customerWith('gone-customer@example.org');
        $guest = self::customerWith('gone-guest@example.org', null, 'trash')['customer'];
        $living = self::customerWith('living@example.org')['customer'];
        $nobody = Uuid::v7()->toRfc4122();

        // A person's line and a customer's line, both alone: each finds the other part.
        foreach ([$person, $deleted, $nobody, $person, $guest, $deleted] as $id) {
            $this->ledger()->record($id, new \DateTimeImmutable('2031-03-02 10:00:00'));
        }
        // The right to be forgotten does not depend on a switch.
        self::getContainer()->get(ModuleStates::class)->save(ModuleRegistry::CUSTOMERS, false);
        $this->events();
        self::assertSame(3, $this->replay());
        self::assertSame([$living], self::db()->fetchFirstColumn('SELECT id FROM customer'));
        self::assertSame([$kept], self::db()->fetchFirstColumn('SELECT id FROM app_user'));
        self::assertEqualsCanonicalizing([['customer_deleted', 'success', $customer], ['customer_deleted', 'success', $guest], ['user_deleted', 'success', $deleted], ['user_deleted', 'not_found', $nobody]], $this->events());
    }

    public function testWhatIsLeftOfACustomerWhoIsGoneAlreadyGoesToo(): void
    {
        $this->empty();
        $this->seedTarget();
        $this->plant();
        self::db()->executeStatement('UPDATE customer SET default_billing_address_id = NULL, main_person_id = NULL');

        // The other rows would hold the customer by their foreign keys, so this is what a backup can bring back alone.
        foreach (['customer_address' => 'customer_id', 'customer_contact' => 'customer_id', 'customer_account' => 'person_id', 'customer_person' => 'id', 'customer' => 'id'] as $table => $column) {
            self::db()->delete($table, [$column => 'person_id' === $column || 'customer_person' === $table ? self::PERSON : self::CUSTOMER]);
        }
        // A registration is found by its own entry in the ledger (RegistrationAdministrationTest).
        self::db()->delete('customer_registration', ['id' => self::REGISTRATION]);
        self::db()->executeStatement('DELETE FROM mail_suppression');
        self::assertContains('post_comment.author_name', $this->found());
        $this->ledger()->record(self::PERSON, new \DateTimeImmutable('2031-03-02 10:00:00'));
        self::assertSame(0, $this->replay(), 'Nobody came back.');
        self::assertSame([], array_values(array_filter($this->found(), static fn (string $place): bool => str_starts_with($place, 'post_comment') || str_starts_with($place, 'customer'))));
    }

    /** @return iterable<string, array{non-empty-list<string>, list<string>}> where it fails and what stays of the customer */
    public static function failures(): iterable
    {
        $row = array_slice(self::PLACES, 0, 17);
        $account = ['customer_session.sess_data', 'invitation.new_email', 'invitation.user_id', 'password_reset_request.user_id', 'remember_device.label', 'remember_device.user_id', 'reset_mail_record.user_id'];
        $mails = ['mail_delivery_report.address', 'mail_intent.address', 'mail_intent.payload', 'mail_intent.recipient_name', 'mail_intent.subject', 'mail_suppression.address'];

        // The first of the two is the look into the accounts of staff, which comes before every area.
        yield 'a provider, whose own work is taken back' => [['~^DELETE FROM invitation~', '~^DELETE FROM invitation~'], [...$row, ...$account, ...$mails]];

        yield 'the rows of the customer, after every provider' => [['~^DELETE FROM customer WHERE~'], [...$row, 'customer_session.sess_data', 'mail_suppression.address']];
    }

    /**
     * One of three erased people fails (#2811, #2511). The customer stays as long as a provider is not done, because the way
     * to the records of the account leads through the customer; otherwise the second replay would find nothing and say success.
     *
     * @param non-empty-list<string> $statements
     * @param list<string>           $left
     */
    #[DataProvider('failures')]
    public function testAFailureStopsNobodyElseAndTheReplayCanBeRepeated(array $statements, array $left): void
    {
        $this->empty();
        $this->seedTarget();
        $this->plant();
        $staff = self::staff('gone@example.org');
        $later = self::customerWith('gone-later@example.org')['customer'];

        foreach ([self::PERSON, $staff, $later] as $id) {
            $this->ledger()->record($id, new \DateTimeImmutable('2031-03-02 10:00:00'));
        }
        self::assertInstanceOf(PersonKernel::class, self::$kernel);
        $fault = self::$kernel->statementFault();
        $fault->reach($statements, static fn (): never => throw new \RuntimeException('An invented failure: ' . self::CANARY));
        $this->events();

        try {
            $this->replay();
            self::fail('A failed erasure must not look like success.');
        } catch (\RuntimeException $failure) {
            self::assertStringContainsString('the security log names the accounts', $failure->getMessage());
        }
        self::assertTrue($fault->met());
        sort($left);
        self::assertSame($left, $this->found());
        self::assertSame([[self::CUSTOMER], []], [self::db()->fetchFirstColumn('SELECT id FROM customer'), self::db()->fetchFirstColumn('SELECT id FROM app_user')], 'Those after it are erased.');
        $events = $this->events();
        $own = array_values(array_filter($events, static fn (array $event): bool => \in_array($event[2], [self::PERSON, self::CUSTOMER], true)));
        self::assertSame(['failure'], array_values(array_unique(array_column($own, 1))), 'No word of success on this id.');
        self::assertSame(['user_deleted', 'failure', self::PERSON], end($own));
        self::assertContains(['user_deleted', 'success', $staff], $events);
        self::assertContains(['customer_deleted', 'success', $later], $events);

        self::assertSame(1, $this->replay());
        self::assertSame([], $this->found());
        self::assertSame([['customer_deleted', 'success', self::CUSTOMER], ['user_deleted', 'not_found', $staff], ['user_deleted', 'not_found', $later]], $this->events(), 'The three ids of the ledger and no other: the first replay wrote none.');
    }

    public function testAFailureAmongTheAccountsKeepsNoAreaFromItsTurn(): void
    {
        $this->empty();
        $this->seedTarget();
        $this->plant();
        $this->ledger()->record(self::PERSON, new \DateTimeImmutable('2031-03-02 10:00:00'));
        self::assertInstanceOf(PersonKernel::class, self::$kernel);
        $fault = self::$kernel->statementFault();
        $fault->reach(['~^DELETE FROM invitation~'], static fn (): never => throw new \RuntimeException('An invented failure.'));
        $this->events();

        try {
            $this->replay();
            self::fail('A failed erasure must not look like success.');
        } catch (\RuntimeException) {
            self::assertTrue($fault->met());
        }
        self::assertSame([], $this->found());
        self::assertSame([['customer_deleted', 'success', self::CUSTOMER], ['user_deleted', 'failure', self::PERSON]], $this->events(), 'The failure is the last word.');
        self::assertSame(0, $this->replay());
    }

    /** An account of staff and customer gets two ids in a move. Afterwards they are two people (R-31-03). */
    public function testADeletedStaffAccountTakesNoCustomerWithIt(): void
    {
        $this->empty();
        $this->seedTarget();
        $staff = self::staff('both@example.org', profiles: [Profile::Editorial]);
        $second = RecordReferences::secondId($staff);
        $customer = self::customerSample('both@example.org', person: ['id' => $second])['customer'];
        self::sample(self::db(), 'customer_account', ['person_id' => $second, 'status' => 'active']);
        $file = (string) $this->export()->path;
        $this->ledger()->record($staff, new \DateTimeImmutable('2031-03-02 10:00:00'));
        self::assertSame(1, $this->replay());
        self::assertSame([[], [$second], [$customer]], [self::db()->fetchFirstColumn('SELECT id FROM app_user'), self::db()->fetchFirstColumn('SELECT id FROM customer_person'), self::db()->fetchFirstColumn('SELECT id FROM customer')], 'The replay.');

        $this->rebuild();
        $this->import($file);
        self::assertSame([[], [$second], [$customer]], [self::db()->fetchFirstColumn('SELECT id FROM app_user'), self::db()->fetchFirstColumn('SELECT id FROM customer_person'), self::db()->fetchFirstColumn('SELECT id FROM customer')], 'The next move.');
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

    /** A customer with an account and a row in every place that can keep something of them. */
    private function plant(bool $company = false): void
    {
        $db = self::db();
        $address = self::CANARY . '@example.org';
        $ownCompany = $company ? ['kind' => 'company', 'company_name' => self::CANARY . ' Ltd', 'vat_id' => self::CANARY] : [];
        self::customerSample($address, person: ['id' => self::PERSON, 'first_name' => 'Erasurecanary', 'job_function' => self::CANARY, 'last_name' => self::CANARY, 'profile_source' => 'customer'], customer: ['id' => self::CUSTOMER, 'revision' => 1, 'source' => 'customer'] + $ownCompany);
        $home = self::sample($db, 'customer_address', ['customer_id' => self::CUSTOMER, 'source' => 'staff', 'postal' => '{"lastName":"' . self::CANARY . '","street":"1","city":"1","country":"DE"}'])['id'];
        $db->update('customer', ['default_billing_address_id' => $home], ['id' => self::CUSTOMER]);
        // One of the person and one of the customer, whose address is blocked too.
        self::sample($db, 'customer_contact', ['customer_id' => self::CUSTOMER, 'person_id' => self::PERSON, 'kind' => 'phone', 'value' => self::CANARY, 'label' => self::CANARY]);
        self::sample($db, 'customer_contact', ['customer_id' => self::CUSTOMER, 'person_id' => null, 'kind' => 'email', 'value' => 'office-' . $address, 'label' => null]);
        self::sample($db, 'mail_suppression', ['address' => 'office-' . $address, 'lifted_at' => null]);
        self::sample($db, 'customer_account', ['id' => self::ACCOUNT, 'person_id' => self::PERSON, 'status' => 'active']);
        self::sample($db, 'customer_registration', ['id' => self::REGISTRATION, 'email' => $address, 'pending_email' => $address, 'first_name' => self::CANARY, 'last_name' => self::CANARY, 'locale' => 'en', 'status' => 'pending']);
        self::sample($db, 'remember_device', ['user_id' => self::ACCOUNT, 'entry' => 'account', 'label' => self::CANARY]);
        self::sample($db, 'invitation', ['user_id' => self::ACCOUNT, 'entry' => 'account', 'purpose' => 'email-change', 'new_email' => 'wished-' . $address]);
        self::sample($db, 'password_reset_request', ['user_id' => self::ACCOUNT, 'entry' => 'account']);
        $token = new PostAuthenticationToken(CustomerUser::of(new CustomerAccount(self::ACCOUNT, new PersonId(self::PERSON), new CustomerId(self::CUSTOMER), 1, true, null)), 'customer', []);
        $db->insert('customer_session', ['sess_id' => bin2hex(random_bytes(16)), 'sess_data' => '_sf2_attributes|' . serialize(['_security_customer' => serialize($token)]), 'sess_lifetime' => 43200, 'sess_time' => 1930212000], ['sess_data' => ParameterType::LARGE_OBJECT]);
        self::sample($db, 'post_comment', ['author_kind' => 'customer', 'account_id' => self::PERSON, 'author_name' => self::CANARY, 'author_email' => null, 'locale' => 'en', 'status' => 'approved', 'parent_id' => null]);
        self::sample($db, 'mail_suppression', ['address' => $address, 'lifted_at' => null]);

        // A mail of the account, one of the person without an account, and those that name neither: a neutral notice, a new
        // password, and the notice to the operator, which holds the address of the customer in its text.
        foreach (['account-closed' => self::ACCOUNT, 'account-registration' => self::PERSON, StaffMails::NEUTRAL_NOTICES[1] => null, SendCustomerReset::MAIL => null, SendCustomerReset::NOTICE => null] as $occasion => $owner) {
            $mail = self::sample($db, 'mail_intent', ['occasion' => $occasion, 'address' => $address, 'account_owner_id' => $owner, 'recipient_name' => self::CANARY, 'subject' => self::CANARY, 'payload' => '{"to":"' . self::CANARY . '"}', 'status' => 'queued', 'snapshot_path' => null]);
            self::sample($db, 'mail_delivery_report', ['intent_id' => $mail['id'], 'address' => $address]);

            if (null === $owner) {
                self::sample($db, 'reset_mail_record', ['id' => $mail['record_id'], 'user_id' => self::ACCOUNT, 'entry' => 'account']);
            }
        }
    }

    /**
     * Every column that holds the canary or one of the three ids. The owner of a mail is left out: Mail keeps the id beside
     * an emptied mail for its budgets, as it does for staff, and the id names nobody any more.
     *
     * @return list<string>
     */
    private function found(): array
    {
        $found = [];

        foreach (self::allTables(self::db()) as $table) {
            foreach (self::db()->iterateAssociative('SELECT * FROM ' . self::db()->quoteSingleIdentifier($table)) as $row) {
                foreach ($row as $column => $value) {
                    $text = \is_resource($value) ? (string) stream_get_contents($value) : (string) $value;

                    if (1 === preg_match('~' . self::CANARY . '|' . self::CUSTOMER . '|' . self::PERSON . '|' . self::ACCOUNT . '~i', $text)) {
                        $found[$table . '.' . $column] = true;
                    }
                }
            }
        }
        unset($found['mail_intent.account_owner_id']);
        ksort($found);

        return array_keys($found);
    }

    /** @return list<array{mixed, mixed, mixed}> event, result and id of every line of the replay in order; the log is empty afterwards */
    private function events(): array
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $events = [];

        foreach ($handler->getRecords() as $record) {
            if ('restore' === ($record->context['actorId'] ?? null)) {
                self::assertStringNotContainsString(self::CANARY, json_encode($record, \JSON_THROW_ON_ERROR));
                $events[] = [$record->context['event'], $record->context['result'], $record->context['userId'] ?? $record->context['customerId']];
            }
        }
        $handler->clear();

        return $events;
    }

    private function people(): ManagePeople
    {
        return self::getContainer()->get(ManagePeople::class);
    }

    private function ledger(): FilesystemAccountErasureLedger
    {
        return self::getContainer()->get(FilesystemAccountErasureLedger::class);
    }

    private function replay(): int
    {
        return self::getContainer()->get(ReplayAccountErasures::class)($this->ledgerPath());
    }

    private function ledgerPath(): string
    {
        return $this->root . '/mail/account-erasures.jsonl';
    }
}
