<?php

declare(strict_types=1);

namespace App\Tests\Functional\Customers;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Staff and a customer that is a company, with no person, one and two (#2860; plan 31, section 25: AK-31-38 for staff and
 * AK-31-40). PersonCustomersTest has the same routes for a private customer.
 */
#[Group('critical')]
final class CompanyCustomersTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private AccountErasureRecorder $ledger;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $container = self::getContainer();
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
        $container->get(SettingsSeeder::class)->seed();
        $this->ledger = new AccountErasureRecorder();
        $container->set(AccountErasureLedger::class, $this->ledger);
        self::signInAs($this->client, self::staff('operator@example.org'));
    }

    public function testACompanyComesWithoutAPersonAndGetsItsFirstOneLater(): void
    {
        $company = $this->send('POST', '', ['companyName' => 'Example Ltd', 'vatId' => 'gb 123.456-789'])->toArray();
        self::assertSame(['company', 'Example Ltd', 'GB123456789', 'staff', 'Example Ltd', null, 1], [$company['kind'], $company['companyName'], $company['vatId'], $company['source'], $company['name'], $company['mainPerson'], $company['version']]);
        $path = '/' . $company['id'];

        $refused = $this->send('PATCH', $path, ['version' => 1, 'mainPerson' => ['firstName' => 'Ada']]);
        self::assertSame([422, [['field' => 'lastName', 'code' => 'required']]], [$refused->getStatusCode(), $refused->toArray(false)['violations']], 'A person without an address has a last name (R-31-113).');
        $taken = $this->send('POST', '', ['mainPerson' => ['email' => 'taken@example.org']])->toArray();
        $refused = $this->send('PATCH', $path, ['version' => 1, 'mainPerson' => ['email' => 'Taken@example.org']]);
        self::assertSame([409, 'customer_exists', $taken['id']], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->toArray(false)['customerId']]);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_person WHERE customer_id = ?', [$company['id']]));

        // Company and person in one change are one revision.
        $changed = $this->send('PATCH', $path, ['version' => 1, 'vatId' => null, 'mainPerson' => ['email' => 'ada@example.org', 'firstName' => 'Ada', 'locale' => 'fr']])->toArray();
        self::assertSame([2, null, 'Example Ltd', 'ada@example.org', 'Ada', 'fr'], [$changed['version'], $changed['vatId'], $changed['name'], $changed['mainPerson']['email'], $changed['mainPerson']['firstName'], $changed['mainPerson']['locale']]);
        // The next change is about that person; a second one is not offered (R-31-139).
        $changed = $this->send('PATCH', $path, ['version' => 2, 'mainPerson' => ['email' => 'countess@example.org']])->toArray();
        self::assertSame([3, 'countess@example.org', 'Ada'], [$changed['version'], $changed['mainPerson']['email'], $changed['mainPerson']['firstName']]);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_person WHERE customer_id = ?', [$company['id']]));
    }

    public function testAnAddressThatIsRefusedLeavesNoCompanyBehind(): void
    {
        $this->send('POST', '', ['mainPerson' => ['email' => 'taken@example.org']]);
        self::assertSame(409, $this->send('POST', '', ['companyName' => 'Example Ltd', 'mainPerson' => ['email' => 'taken@example.org']])->getStatusCode());
        self::assertSame([1, 1], [$this->rows('customer'), $this->rows('customer_person')]);
    }

    /** AK-31-38 for staff: nobody is left without a customer, and a private customer keeps nothing of a company. */
    public function testTheKindChangesByItsRules(): void
    {
        $customer = $this->send('POST', '', ['mainPerson' => ['email' => 'ada@example.org', 'firstName' => 'Ada']])->toArray();
        $path = '/' . $customer['id'];
        $refused = $this->send('PATCH', $path, ['version' => 1, 'kind' => 'company']);
        self::assertSame([422, [['field' => 'companyName', 'code' => 'required']]], [$refused->getStatusCode(), $refused->toArray(false)['violations']]);

        $company = $this->send('PATCH', $path, ['version' => 1, 'companyName' => 'Example Ltd', 'vatId' => 'DE123456789'])->toArray();
        self::assertSame(['company', 'Example Ltd', 'DE123456789', 2], [$company['kind'], $company['companyName'], $company['vatId'], $company['version']]);
        $private = $this->send('PATCH', $path, ['version' => 2, 'kind' => 'person'])->toArray();
        self::assertSame(['person', null, null, 'Ada', 3], [$private['kind'], $private['companyName'], $private['vatId'], $private['name'], $private['version']]);
        self::assertSame(3, $this->send('PATCH', $path, ['version' => 3, 'kind' => 'person', 'companyName' => null])->toArray()['version'], 'A change without a difference keeps the version.');

        // Two persons, and none: a private customer has exactly one.
        self::personBeside($customer['id'], 'bruno@example.org');
        $empty = $this->send('POST', '', ['companyName' => 'Nobody Ltd'])->toArray();

        foreach ([[$path, 3], ['/' . $empty['id'], 1]] as [$of, $version]) {
            $refused = $this->send('PATCH', $of, ['version' => $version, 'kind' => 'person']);
            self::assertSame([409, 'state_conflict'], [$refused->getStatusCode(), $refused->toArray(false)['code']]);
        }
        self::assertSame(['company', 'company'], self::db()->fetchFirstColumn('SELECT kind FROM customer'));
        self::assertSame([2, 1], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_person WHERE customer_id = ?', [$customer['id']]), (int) self::db()->fetchOne('SELECT revision FROM customer WHERE id = ?', [$empty['id']])]);
    }

    /** R-31-128. What else goes and stays is in CompanyPersonErasureTest. */
    public function testOnePersonOfACompanyIsErasedAndTheLastOneToo(): void
    {
        ['customer' => $company, 'person' => $ada] = self::customerWith('ada@example.org', null);
        $path = '/' . $company . '/persons/';
        $private = $this->send('DELETE', $path . $ada, ['version' => 1]);
        self::assertSame([409, 'state_conflict'], [$private->getStatusCode(), $private->toArray(false)['code']], 'The person of a private customer goes with the customer.');
        $bruno = self::personBeside($company, 'bruno@example.org')['person'];
        $foreign = self::customerWith('foreign@example.org', null)['person'];

        foreach ([$foreign, $company, Uuid::v7()->toRfc4122()] as $nobody) {
            self::assertSame(404, $this->send('DELETE', $path . $nobody, ['version' => 1])->getStatusCode());
        }
        $stale = $this->send('DELETE', $path . $ada, ['version' => 9]);
        self::assertSame([409, 'version_conflict', 1], [$stale->getStatusCode(), $stale->toArray(false)['code'], $stale->toArray(false)['currentVersion']]);
        self::assertSame(422, $this->send('DELETE', $path . $ada, [])->getStatusCode());
        self::db()->executeStatement("UPDATE customer SET status = 'trash' WHERE id = ?", [$company]);
        self::assertSame(404, $this->send('DELETE', $path . $ada, ['version' => 1])->getStatusCode(), 'In the trash the customer goes as a whole.');
        self::db()->executeStatement("UPDATE customer SET status = 'active' WHERE id = ?", [$company]);
        $this->ledger->fail = true;
        self::assertSame(503, $this->send('DELETE', $path . $ada, ['version' => 1])->getStatusCode());
        $this->ledger->fail = false;
        self::assertSame([3, 1, []], [$this->rows('customer_person'), (int) self::db()->fetchOne('SELECT revision FROM customer WHERE id = ?', [$company]), $this->ledger->recorded], 'Without a line of the ledger nothing goes.');

        $log = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $log);
        self::assertSame(204, $this->send('DELETE', $path . strtoupper($ada), ['version' => 1])->getStatusCode());
        $lines = array_values(array_filter($log->getRecords(), static fn (\Monolog\LogRecord $line): bool => 'customer_person_deleted' === ($line->context['event'] ?? null)));
        self::assertSame([['success', $company, $ada]], array_map(static fn (\Monolog\LogRecord $line): array => [$line->context['result'], $line->context['customerId'], $line->context['personId']], $lines));
        $after = $this->client->request('GET', '/api/admin/customers/' . $company)->toArray();
        self::assertSame([2, $bruno, 'Beside Ltd'], [$after['version'], $after['mainPerson']['id'], $after['name']]);
        self::assertSame(204, $this->send('DELETE', $path . $bruno, ['version' => 2])->getStatusCode());
        $after = $this->client->request('GET', '/api/admin/customers/' . $company)->toArray();
        self::assertSame([3, null, 'Beside Ltd'], [$after['version'], $after['mainPerson'], $after['name']]);
        self::assertSame([$ada, $bruno], $this->ledger->recorded, 'A line for each person and none for the company.');
    }

    /** #3050: after the removal no address has the person as recipient; staff see before it which texts name them and stay. */
    public function testStaffSeeWhereACompanyNamesAPersonAndTheRemovalClearsTheRecipient(): void
    {
        ['customer' => $company, 'person' => $ada] = self::customerWith('ada@example.org', null, firstName: 'Ada', lastName: 'Winter');
        $bruno = self::personBeside($company, 'bruno@example.org')['person'];
        self::db()->update('customer_person', ['job_function' => "Ada's assistant"], ['id' => $bruno]);
        self::db()->update('customer', ['company_name' => 'Winter Ltd'], ['id' => $company]);
        $address = static function (array $postal, string $source = 'customer', ?string $shared = null) use ($company): string {
            self::db()->insert('customer_address', ['id' => $id = Uuid::v7()->toRfc4122(), 'customer_id' => $company, 'source' => $source, 'shared_at' => $shared, 'created_at' => '2031-03-01 10:00:0' . self::db()->fetchOne('SELECT COUNT(*) FROM customer_address'), 'updated_at' => '2031-03-01 10:00:00', 'postal' => json_encode($postal + ['street' => 'Street 1', 'city' => 'Dormagen', 'country' => 'DE'], \JSON_THROW_ON_ERROR)]);

            return $id;
        };
        $contact = static function (?string $person, string $value, ?string $label) use ($company): string {
            self::db()->insert('customer_contact', ['id' => $id = Uuid::v7()->toRfc4122(), 'customer_id' => $company, 'person_id' => $person, 'kind' => 'phone', 'value' => $value, 'label' => $label, 'created_at' => '2031-03-01 10:00:0' . self::db()->fetchOne('SELECT COUNT(*) FROM customer_contact'), 'updated_at' => '2031-03-01 10:00:00', 'source' => 'staff']);

            return $id;
        };
        $home = $address(['firstName' => 'Ada', 'lastName' => 'WINTER', 'line2' => 'Room of Ada', 'phone' => '+49 1']);
        $office = $address(['firstName' => 'Ada', 'lastName' => 'Winter', 'company' => 'Harbour Ltd'], 'staff', '2031-03-01 10:00:00');
        $family = $address(['firstName' => 'Eve', 'lastName' => 'Winter', 'company' => 'Winter Ltd']);
        $address(['firstName' => 'Adam', 'lastName' => 'Winterberg', 'street' => 'Adalbert Street 1']);
        $contact($ada, '+49 2', 'Ada at home');
        $desk = $contact(null, '+49 3', 'Mrs Winter');
        $contact(null, '+49 4', 'Reception');
        $path = '/api/admin/customer-records/' . $company . '/persons/' . $ada . '/mentions';

        $seen = $this->client->request('GET', $path)->toArray();
        self::assertSame(1, $seen['version']);
        self::assertSame([
            ['address', $home, 'recipient', 'Ada WINTER', true],
            ['address', $office, 'recipient', 'Ada Winter', true],
            ['company', null, 'companyName', 'Winter Ltd', false],
            ['address', $home, 'phone', '+49 1', false],
            ['address', $home, 'line2', 'Room of Ada', false],
            ['address', $family, 'recipient', 'Eve Winter', false],
            ['contactDetail', $desk, 'label', 'Mrs Winter', false],
            ['person', $bruno, 'function', "Ada's assistant", false],
        ], array_map(array_values(...), $seen['items']));
        $foreign = self::customerWith('foreign@example.org', null)['person'];
        self::assertSame(404, $this->client->request('GET', str_replace($ada, $foreign, $path))->getStatusCode());

        self::assertSame(404, $this->client->request('GET', '/api/admin/customer-records/' . Uuid::v7()->toRfc4122() . '/persons/' . $ada . '/mentions')->getStatusCode());

        self::assertSame(204, $this->send('DELETE', '/' . $company . '/persons/' . $ada, ['version' => 1])->getStatusCode());
        $book = array_column($this->client->request('GET', '/api/admin/customers/' . $company . '/addresses')->toArray()['items'], null, 'id');
        $recipient = static fn (array $row): array => [$row['firstName'], $row['lastName'], $row['company'], $row['source'], null !== $row['sharedAt']];
        self::assertSame(['', '', 'Winter Ltd', 'customer', false], $recipient($book[$home]));
        self::assertSame(['', '', 'Harbour Ltd', 'staff', true], $recipient($book[$office]), 'Who sees the address stays as it was.');
        self::assertSame(['Eve', 'Winter', 'Winter Ltd', 'customer', false], $recipient($book[$family]));
        self::assertSame(['Room of Ada', 'Street 1', '+49 1'], [$book[$home]['line2'], $book[$home]['street'], $book[$home]['phone']], 'A text of somebody is not changed.');
        self::assertCount(4, $book);
        self::assertSame(["Ada's assistant", 'Mrs Winter'], [self::db()->fetchOne('SELECT job_function FROM customer_person WHERE id = ?', [$bruno]), self::db()->fetchOne('SELECT label FROM customer_contact WHERE id = ?', [$desk])]);
        self::assertSame(404, $this->client->request('GET', $path)->getStatusCode());

        // While staff keep the company to themselves, its name must not appear in an address that the customer sees (R-31-70).
        self::db()->update('customer', ['source' => 'staff', 'shared_at' => null], ['id' => $company]);
        $hidden = $address(['firstName' => 'Bruno', 'lastName' => 'Beside']);
        self::assertSame(204, $this->send('DELETE', '/' . $company . '/persons/' . $bruno, ['version' => 2])->getStatusCode());
        $book = array_column($this->client->request('GET', '/api/admin/customers/' . $company . '/addresses')->toArray()['items'], null, 'id');
        self::assertSame(['', '', 'Winter Ltd', 'staff', false], $recipient($book[$hidden]));
    }

    /** The answer is made of texts that staff typed, so it needs the right to change them; the export needs the right to read. */
    /** @return iterable<string, array{array<string, ?string>, array<string, string>, list<string>, list<string>}> */
    public static function names(): iterable
    {
        yield 'every text of an address' => [['first_name' => 'Ada', 'last_name' => 'Winter'], ['city' => 'Winterberg', 'region' => 'near Ada Winter', 'postalCode' => 'Ada', 'line2' => ''], ['near Ada Winter', 'Ada'], ['A label']];

        yield 'a name of one letter' => [['first_name' => null, 'last_name' => 'A'], ['line2' => 'Staircase A', 'region' => 'a side street', 'city' => 'Aachen'], ['Staircase A', 'A, mobile'], ['Only a label', 'A, mobile']];

        yield 'a short first name beside a long one' => [['first_name' => 'A', 'last_name' => 'Winter'], ['line2' => 'Staircase A', 'region' => 'for A. Winter'], ['for A. Winter'], ['A, mobile']];

        yield 'two short names' => [['first_name' => 'A', 'last_name' => 'B'], ['line2' => 'Staircase A', 'region' => 'for A B'], ['for A B'], ['A, mobile']];
    }

    /**
     * R-31-128, #3060: no text field of an address is missing, and nobody's name is too short to be found.
     *
     * @param array<string, ?string> $name
     * @param array<string, string>  $postal
     * @param list<string>           $listed
     * @param list<string>           $labels
     */
    #[DataProvider('names')]
    public function testTheRemovalListsEveryTextWithTheNameAlsoAShortOne(array $name, array $postal, array $listed, array $labels): void
    {
        ['customer' => $company, 'person' => $person] = self::customerWith('ada@example.org', null);
        self::db()->update('customer_person', $name, ['id' => $person]);
        self::personBeside($company, 'bruno@example.org');
        self::db()->update('customer', ['company_name' => 'Harbour Ltd'], ['id' => $company]);
        self::db()->insert('customer_address', ['id' => Uuid::v7()->toRfc4122(), 'customer_id' => $company, 'source' => 'staff', 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00', 'postal' => json_encode($postal + ['company' => 'Harbour Ltd', 'street' => 'Street 1', 'city' => 'Dormagen', 'country' => 'DE'], \JSON_THROW_ON_ERROR)]);

        foreach ($labels as $n => $label) {
            self::db()->insert('customer_contact', ['id' => Uuid::v7()->toRfc4122(), 'customer_id' => $company, 'person_id' => null, 'kind' => 'phone', 'value' => '+49 2133 55501' . $n, 'label' => $label, 'created_at' => '2031-03-01 10:00:0' . $n, 'updated_at' => '2031-03-01 10:00:00', 'source' => 'staff']);
        }
        $seen = $this->client->request('GET', '/api/admin/customer-records/' . $company . '/persons/' . $person . '/mentions')->toArray()['items'];

        self::assertEqualsCanonicalizing($listed, array_column($seen, 'value'));
    }

    /** R-31-128, #3060: a number can be known from an address of the person only. It is listed wherever it stands, and no text is changed. */
    public function testTheRemovalListsANumberThatOnlyAnAddressOfThePersonHolds(): void
    {
        ['customer' => $company, 'person' => $ada] = self::customerWith('ada@example.org', null, firstName: 'Ada', lastName: 'Winter');
        $bruno = self::personBeside($company, 'bruno@example.org')['person'];
        self::db()->update('customer_person', ['job_function' => 'Dials 0170 5550102 for orders'], ['id' => $bruno]);
        $texts = [
            ['firstName' => 'Ada', 'lastName' => 'Winter', 'phone' => '+49 170 5550102'],
            ['company' => 'Harbour Ltd', 'phone' => '0170/5550102'],
            ['company' => 'Harbour Ltd', 'line2' => 'Gate 2, call 0049 170 555 01 02'],
            ['company' => 'Harbour Ltd', 'phone' => '0170 5550103'],
        ];

        foreach ($texts as $n => $postal) {
            self::db()->insert('customer_address', ['id' => Uuid::v7()->toRfc4122(), 'customer_id' => $company, 'source' => 'staff', 'created_at' => '2031-03-01 10:00:0' . $n, 'updated_at' => '2031-03-01 10:00:00', 'postal' => json_encode($postal + ['street' => 'Street 1', 'city' => 'Dormagen', 'country' => 'DE'], \JSON_THROW_ON_ERROR)]);
        }
        self::db()->insert('customer_contact', ['id' => Uuid::v7()->toRfc4122(), 'customer_id' => $company, 'person_id' => null, 'kind' => 'phone', 'value' => '0170 555 0102', 'label' => 'Emergency', 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00', 'source' => 'staff']);
        $kept = static fn (): array => [self::db()->fetchOne('SELECT job_function FROM customer_person WHERE id = ?', [$bruno]), self::db()->fetchOne('SELECT value FROM customer_contact WHERE customer_id = ?', [$company])];
        $before = $kept();
        $seen = $this->client->request('GET', '/api/admin/customer-records/' . $company . '/persons/' . $ada . '/mentions')->toArray();

        self::assertSame(['Ada Winter', '+49 170 5550102', '0170/5550102', 'Gate 2, call 0049 170 555 01 02', '0170 555 0102', 'Dials 0170 5550102 for orders'], array_column($seen['items'], 'value'));
        self::assertSame(204, $this->send('DELETE', '/' . $company . '/persons/' . $ada, ['version' => $seen['version']])->getStatusCode());
        self::assertSame($before, $kept());
    }

    /** @return iterable<string, array{array{?string, string}, list<string>, list<string>}> the person, their name as recipient, other names */
    public static function sameNames(): iterable
    {
        yield 'an accent is another person' => [['José', 'García'], ['José García', "Jose\u{301} Garci\u{301}a", 'JOSÉ GARCÍA', "José\u{a0} García"], ['Jose Garcia', 'José Garcia', 'Jose García', 'JOSE GARCIA']];

        yield 'the name without accents' => [['Jose', 'Garcia'], ['Jose Garcia', 'jose  garcia'], ['José García']];

        yield 'a sharp s is not two of them' => [['Eva', 'Weiß'], ['Eva Weiß', 'EVA WEIẞ'], ['Eva Weiss']];
    }

    /**
     * R-31-128, #3050, round 5: what is taken away without a question has the very name, whatever its case, spaces and encoding. A
     * name that only looks alike can be somebody else's: staff see it in the list and it stays.
     *
     * @param array{string, string} $name
     * @param list<string>          $same
     * @param list<string>          $others
     */
    #[DataProvider('sameNames')]
    public function testOnlyTheVeryNameIsClearedAndALikeOneIsListed(array $name, array $same, array $others): void
    {
        ['customer' => $company, 'person' => $person] = self::customerWith('jose@example.org', null, firstName: $name[0], lastName: $name[1]);
        self::personBeside($company, 'bruno@example.org');
        self::db()->update('customer', ['company_name' => 'Harbour Ltd'], ['id' => $company]);
        $recipients = [];

        foreach ([...$same, ...$others] as $n => $recipient) {
            [$first, $last] = explode(' ', $recipient, 2);
            self::db()->insert('customer_address', ['id' => $id = Uuid::v7()->toRfc4122(), 'customer_id' => $company, 'source' => 'staff', 'created_at' => '2031-03-01 10:00:0' . $n, 'updated_at' => '2031-03-01 10:00:00', 'postal' => json_encode(['firstName' => $first, 'lastName' => $last, 'street' => 'Street 1', 'city' => 'Dormagen', 'country' => 'DE'], \JSON_THROW_ON_ERROR)]);
            $recipients[$id] = $recipient;
        }
        $seen = $this->client->request('GET', '/api/admin/customer-records/' . $company . '/persons/' . $person . '/mentions')->toArray()['items'];
        $marked = array_column(array_filter($seen, static fn (array $one): bool => 'recipient' === $one['field']), 'cleared', 'id');
        self::assertEqualsCanonicalizing(array_keys($recipients), array_keys($marked), 'Every one of them is on the screen.');
        self::assertSame(array_map(static fn (string $one): bool => \in_array($one, $same, true), $recipients), array_replace($recipients, $marked));

        self::assertSame(204, $this->send('DELETE', '/' . $company . '/persons/' . $person, ['version' => 1])->getStatusCode());
        $left = [];

        foreach (self::db()->fetchAllKeyValue('SELECT id, postal FROM customer_address WHERE customer_id = ?', [$company]) as $id => $postal) {
            $row = json_decode((string) $postal, true, flags: \JSON_THROW_ON_ERROR);
            $left[$id] = trim($row['firstName'] . ' ' . $row['lastName']);
        }
        self::assertEquals(array_map(static fn (string $one): string => \in_array($one, $same, true) ? '' : $one, $recipients), $left);
    }

    public function testWhoMayOnlyReadCustomersExportsAPersonButDoesNotGetTheMentions(): void
    {
        ['customer' => $company, 'person' => $ada] = self::customerWith('ada@example.org', null);
        self::personBeside($company, 'bruno@example.org');
        $path = '/api/admin/customer-records/' . $company . '/persons/' . $ada;

        foreach ([['customers.read', 'customers.delete'], ['customers.read', 'customers.write']] as $rights) {
            self::ensureKernelShutdown();
            $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
            $client->disableReboot();
            self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
            $catalog = self::createStub(PermissionCatalog::class);
            $catalog->method('actionsFor')->willReturn(['admin.access', ...$rights]);
            self::getContainer()->set(PermissionCatalog::class, $catalog);
            self::signInAs($client, self::staff($rights[1] . '@example.org'));
            $mentions = $client->request('GET', $path . '/mentions');
            self::assertSame('customers.write' === $rights[1] ? 200 : 403, $mentions->getStatusCode(), $rights[1]);
            self::assertSame(200, $client->request('GET', $path . '/export?version=1&scope=contact_person')->getStatusCode(), $rights[1]);
        }
    }

    public function testTelephoneSpellingsInListAndPalette(): void
    {
        $id = $this->send('POST', '', ['companyName' => 'Office Ltd'])->toArray()['id'];
        $number = '+49 40 66969 333';
        $mobile = '+49 (0)171 39200 63';
        $fax = '+49 (30) 982/34-5.67';

        foreach (['phone' => $number, 'mobile' => $mobile, 'fax' => $fax, 'email' => '123.456@example.org'] as $kind => $value) {
            self::db()->insert('customer_contact', ['id' => Uuid::v7()->toRfc4122(), 'customer_id' => $id, 'person_id' => null, 'kind' => $kind, 'value' => $value, 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00', 'source' => 'staff']);
        }

        $directory = $this->client->request('GET', '/api/admin/customer-records?q=66969')->toArray()['items'];
        self::assertSame($number, $directory[0]['directoryContact']);
        self::assertArrayNotHasKey('matchedPerson', $directory[0]);

        $landline = array_fill_keys([$number, '+49 (0)40 66969 333', '040 66969 333', '+4940 66969 333', '4066969333', '(040) 66969-333', '0049/40.66969333', '66969'], $number);
        $other = ['+491713920063' => $mobile, '0171 3920063' => $mobile, '03098234567' => $fax];
        $misses = array_fill_keys(['40(0)66', '4066', '040x66969333', '123456', '40%66969'], null);

        foreach ($landline + $other + $misses as $input => $expected) {
            $query = (string) $input;
            $matches = null !== $expected;
            $list = $this->client->request('GET', '/api/admin/customers?q=' . rawurlencode($query))->toArray();
            self::assertSame($matches ? [$id] : [], array_column($list['items'], 'id'), $query);
            $hits = $this->client->request('GET', '/api/admin/search/customers?q=' . rawurlencode($query))->toArray()['items'];
            self::assertSame($matches ? ['/customers/' . $id] : [], array_column($hits, 'route'), $query);

            if ($matches) {
                self::assertSame($expected, $hits[0]['meta']);
                self::assertArrayNotHasKey('telephone', $hits[0]);
            }
        }
    }

    public function testInternationalCallersFindNationalNumbersInBothSearches(): void
    {
        $id = $this->send('POST', '', ['companyName' => 'Office Ltd'])->toArray()['id'];

        foreach ([
            ['030 98234', ['+4930 98234', '0049 30 98234', '+44 30 98234'], ['+49 30 9823', '+49 30 98235']],
            ['22 765 4321', ['+48 22 7654321'], ['+48 7654321']],
            ['212 555 0198', ['+1 212 555 0198'], ['+1234 2125550198']],
            ['02 345 6789', ['+420 2 345 6789'], ['42023456789']],
            ['+48 22 1234567', ['22 1234567'], ['+49 22 1234567']],
            ['001 212 555 0123', ['2125550123'], ['+1 2125550124']],
        ] as [$value, $hits, $misses]) {
            self::db()->insert('customer_contact', ['id' => Uuid::v7()->toRfc4122(), 'customer_id' => $id, 'person_id' => null, 'kind' => 'phone', 'value' => $value, 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00', 'source' => 'staff']);

            foreach ([...$hits, ...$misses] as $input) {
                $expected = \in_array($input, $hits, true);
                $query = '?q=' . rawurlencode($input);
                $list = $this->client->request('GET', '/api/admin/customers' . $query)->toArray()['items'];
                self::assertSame($expected ? [$id] : [], array_column($list, 'id'), $input);
                $records = $this->client->request('GET', '/api/admin/customer-records' . $query)->toArray()['items'];
                self::assertSame($expected ? [$id] : [], array_column($records, 'id'), $input);
                $palette = $this->client->request('GET', '/api/admin/search/customers' . $query)->toArray()['items'];
                self::assertSame($expected ? [$value] : [], array_column($palette, 'meta'), $input);
            }
        }
    }

    public function testDirectoryPrefersMainPersonForSharedMatches(): void
    {
        ['customer' => $company, 'person' => $main] = self::customerWith('ada@shared.example', null, firstName: 'Ada', lastName: 'Winter');
        self::personBeside($company, 'bruno@shared.example', firstName: 'Bruno', lastName: 'Winter');
        self::db()->executeStatement("UPDATE customer SET company_name = 'Bruno Ltd' WHERE id = ?", [$company]);

        foreach (['shared.example', 'Winter', 'Bruno'] as $term) {
            $items = $this->client->request('GET', '/api/admin/customer-records?q=' . $term)->toArray()['items'];
            self::assertCount(1, $items);
            self::assertSame([$main, 'ada@shared.example'], [$items[0]['mainPerson']['id'], $items[0]['directoryContact']], $term);
            self::assertArrayNotHasKey('matchedPerson', $items[0], $term);
        }
    }

    /** AK-31-40: one name everywhere, and one row for a customer, whoever and whatever is found. */
    public function testListAndPaletteShowOneNameAndFindACustomerOnce(): void
    {
        ['customer' => $company, 'person' => $ada] = self::customerWith('ada@example.org', null, firstName: 'Ada', lastName: 'Zander');
        $bruno = self::personBeside($company, 'bruno@example.org', firstName: 'Bruno', lastName: 'Winter')['person'];
        self::db()->executeStatement("UPDATE customer SET vat_id = 'DE123456789' WHERE id = ?", [$company]);
        $dates = ['created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00', 'source' => 'staff'];
        self::db()->insert('customer_contact', ['id' => Uuid::v7()->toRfc4122(), 'customer_id' => $company, 'person_id' => null, 'kind' => 'email', 'value' => 'invoices@example.org'] + $dates);
        self::db()->insert('customer_contact', ['id' => Uuid::v7()->toRfc4122(), 'customer_id' => $company, 'person_id' => $bruno, 'kind' => 'mobile', 'value' => '+49 170 55'] + $dates);
        $empty = $this->send('POST', '', ['companyName' => 'Alone Ltd'])->toArray()['id'];
        $named = self::customerWith('kim@example.org', null, firstName: 'Kim', lastName: 'Miller')['customer'];
        $nameless = self::customerWith('nameless@example.org', null, firstName: null, lastName: null)['customer'];

        $directory = fn (string $term): array => $this->client->request('GET', '/api/admin/customer-records?q=' . rawurlencode($term))->toArray()['items'];

        foreach (['Winter', 'bruno@example.org', '17055'] as $term) {
            $hit = $directory($term);
            self::assertCount(1, $hit);
            self::assertSame(['Bruno Winter', 'bruno@example.org', $ada], [$hit[0]['matchedPerson'], $hit[0]['directoryContact'], $hit[0]['mainPerson']['id']]);
        }
        self::assertArrayNotHasKey('matchedPerson', $directory('Zander')[0]);
        self::assertArrayNotHasKey('matchedPerson', $directory('Alone Ltd')[0]);

        $names = [$company => 'Beside Ltd', $empty => 'Alone Ltd', $named => 'Kim Miller', $nameless => 'nameless@example.org'];
        $list = fn (string $query): array => $this->client->request('GET', '/api/admin/customers?' . $query)->toArray();
        self::assertEqualsCanonicalizing($names, array_column($list('')['items'], 'name', 'id'));

        foreach ($names as $id => $name) {
            self::assertSame($name, $this->client->request('GET', '/api/admin/customers/' . $id)->toArray()['name']);
            $found = $this->client->request('GET', '/api/admin/search/customers?q=' . rawurlencode($name))->toArray()['items'];
            self::assertSame([[$name, '/customers/' . $id]], array_map(static fn (array $item): array => [$item['title'], $item['route']], $found));
        }

        foreach (['beside', 'de12345', 'zander', 'Bruno Win', 'bruno@', 'invoices@', '170 55'] as $words) {
            self::assertSame([1, [$company]], [$list('q=' . rawurlencode($words))['total'], array_column($list('q=' . rawurlencode($words))['items'], 'id')], $words);
            $found = $this->client->request('GET', '/api/admin/search/customers?q=' . rawurlencode($words))->toArray()['items'];
            self::assertSame([['Beside Ltd', '/customers/' . $company]], array_map(static fn (array $item): array => [$item['title'], $item['route']], $found), $words);
        }
        self::assertSame([$empty, $company, $named, $nameless], array_column($list('sort=name')['items'], 'id'), 'By the name that the list shows, the private customer by the last name.');
        self::assertSame($empty, array_last($list('sort=email')['items'])['id'], 'A customer without an address comes last.');
        self::assertSame($empty, array_last($list('sort=email&direction=desc')['items'])['id']);
        self::assertSame([[2, ['all' => 2, 'guest' => 2, 'account' => 0, 'trash' => 0]], [2, ['all' => 2, 'guest' => 2, 'account' => 0, 'trash' => 0]]], [[$list('kind=company')['total'], $list('kind=company')['counts']], [$list('kind=person')['total'], $list('kind=person')['counts']]]);

        // An account of the second person makes no guest of the customer, and no second row.
        self::accountOf($bruno, 'active');
        self::assertSame(['all' => 4, 'guest' => 3, 'account' => 1, 'trash' => 0], $list('')['counts']);
        self::assertSame([[$company], [$ada]], [array_column($list('status=account')['items'], 'id'), array_column(array_column($list('status=account')['items'], 'mainPerson'), 'id')]);
    }

    /** AK-31-40 for names with accents: SQLite folds ASCII only, and the list still finds what somebody reads in it (#2868). */
    public function testANameWithAnAccentIsFoundAsItIsTyped(): void
    {
        $school = self::customerWith('school@example.org', null, firstName: 'Élodie', lastName: 'Öztürk')['customer'];
        self::personBeside($school, 'second@example.org', firstName: 'Łukasz', lastName: 'Świątek');
        self::db()->executeStatement("UPDATE customer SET company_name = 'École Żółty Dzban' WHERE id = ?", [$school]);
        self::customerWith('other@example.org', null, firstName: 'Ecole', lastName: 'Zolty');

        foreach (['École', 'école', 'ÉCOLE', 'École Żółty Dzban', 'żółty', 'ŻÓŁTY', 'Élodie Öztürk', 'élodie', 'Łukasz', 'świątek', 'ŁUKASZ ŚWIĄTEK'] as $words) {
            self::assertContains($school, array_column($this->client->request('GET', '/api/admin/customers?q=' . rawurlencode($words))->toArray()['items'], 'id'), $words);
            self::assertContains('/customers/' . $school, array_column($this->client->request('GET', '/api/admin/search/customers?q=' . rawurlencode($words))->toArray()['items'], 'route'), $words);
        }
    }

    /** The palette has room for five customers, and one with many matching contact details takes the place of no other. */
    public function testManyMatchesOfOneCustomerHideNoOther(): void
    {
        $customers = [];

        foreach (range(1, 5) as $number) {
            $customers[] = $id = self::customerWith('holder-' . $number . '@example.org', null)['customer'];

            foreach (range(1, $number > 3 ? 1 : 20) as $detail) {
                self::db()->insert('customer_contact', ['id' => Uuid::v7()->toRfc4122(), 'customer_id' => $id, 'person_id' => null, 'kind' => 'phone', 'value' => '+49 2133 ' . $number . $detail, 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00', 'source' => 'staff']);
            }
        }
        $found = $this->client->request('GET', '/api/admin/search/customers?q=2133')->toArray()['items'];
        self::assertSame(array_map(static fn (string $id): string => '/customers/' . $id, $customers), array_column($found, 'route'));
    }

    /** Plan 31, 25.6: the company, else the last name, then the first name, then the address; the id decides what is left. */
    public function testTheOrderByNameIsTheOneOfADirectoryAndHoldsAcrossPages(): void
    {
        $rows = [
            'Bo Åberg'            => self::customerWith('bo@example.org', null, firstName: 'Bo', lastName: 'Åberg'),
            'Ada Zander'          => self::customerWith('ada@example.org', null, firstName: 'Ada', lastName: 'Zander'),
            'Zoe Adams'           => self::customerWith('zoe@example.org', null, firstName: 'Zoe', lastName: 'Adams'),
            'Bea Adams'           => self::customerWith('bea@example.org', null, firstName: 'Bea', lastName: 'Adams'),
            'Kim Miller, later'   => self::customerWith('kim-z@example.org', null, firstName: 'Kim', lastName: 'Miller'),
            'Kim Miller, earlier' => self::customerWith('kim-a@example.org', null, firstName: 'Kim', lastName: 'Miller'),
            'only a first name'   => self::customerWith('first@example.org', null, firstName: 'Carl', lastName: null),
            'without a name'      => self::customerWith('nameless@example.org', null, firstName: null, lastName: null),
        ];
        $ids = array_map(static fn (array $row): string => $row['customer'], $rows);
        $ids['a company'] = $this->send('POST', '', ['companyName' => 'dormagen Ltd'])->toArray()['id'];
        $list = fn (string $query): array => array_column($this->client->request('GET', '/api/admin/customers?sort=name&' . $query)->toArray()['items'], 'id');
        $order = ['Bo Åberg', 'Bea Adams', 'Zoe Adams', 'only a first name', 'a company', 'Kim Miller, earlier', 'Kim Miller, later', 'without a name', 'Ada Zander'];
        self::assertSame($order, array_map(static fn (string $id): string => (string) array_search($id, $ids, true), $list('direction=asc')));
        self::assertSame(array_reverse($order), array_map(static fn (string $id): string => (string) array_search($id, $ids, true), $list('direction=desc')));

        // Companies of one name without a person: nothing but the id is left to tell them apart, in both directions.
        $same = array_map(static fn (): string => Uuid::v4()->toRfc4122(), range(1, 32));

        foreach ($same as $id) {
            self::db()->insert('customer', ['id' => $id, 'kind' => 'company', 'company_name' => 'Same Ltd', 'source' => 'staff', 'status' => 'active', 'revision' => 1, 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00']);
        }
        sort($same);
        self::assertSame($ids['Bo Åberg'], $list('direction=asc&size=20&page=1')[0]);
        self::assertSame($ids['Bo Åberg'], $list('direction=desc&size=20&page=3')[0]);
        self::assertSame($same, [...$list('direction=asc&q=same&size=20&page=1'), ...$list('direction=asc&q=same&size=20&page=2')]);
        self::assertSame($same, [...$list('direction=desc&q=same&size=20&page=1'), ...$list('direction=desc&q=same&size=20&page=2')]);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    private function rows(string $table): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM ' . $table);
    }

    /** @param array<string, mixed> $body */
    private function send(string $method, string $suffix, array $body): ResponseInterface
    {
        return $this->client->request($method, '/api/admin/customers' . $suffix, [
            'headers' => ['Origin' => self::SITE, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'],
            'body'    => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR),
        ]);
    }
}
