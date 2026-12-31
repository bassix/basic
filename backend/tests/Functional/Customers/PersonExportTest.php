<?php

declare(strict_types=1);

namespace App\Tests\Functional\Customers;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\CustomerAccount\Application\Registration;
use App\Core\Customers\Application\Person\CustomerAddresses;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\ManageContacts;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Customers\Application\Person\Viewer;
use App\Core\Customers\Domain\Person\PostalAddress;
use App\Core\Identity\Application\AccountExportBudget;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\BrokenStorage;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\InterferingLockStore;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SampleRows;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TableSnapshot;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpKernel\KernelEvents;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The data export of the person model, for the customer and for staff (#2511; plan 31, section 13, R-31-48, R-31-72,
 * AK-31-17): the same keys, the self projection without a trace of what staff keep hidden.
 */
#[Group('critical')]
final class PersonExportTest extends ApiTestCase
{
    use CustomerAccounts;
    use SampleRows;
    use StaffAccounts;

    private const string EMAIL = 'carla@example.org';

    /** Later than every moment a test gives an address a new holder: a change says nothing about whose an entry is. */
    private const string TOUCHED = '2031-03-05 10:00:00';

    private const array HOME = ['firstName' => 'Carla', 'lastName' => 'Customer', 'company' => '', 'street' => 'Home Street 1', 'line2' => '', 'postalCode' => '41542', 'city' => 'Dormagen', 'region' => '', 'country' => 'DE', 'phone' => ''];

    /** Of a private customer; the file of a person of a company ends after `persons` (R-31-130). */
    private const array KEYS = ['customer', 'persons', 'contacts', 'addresses'];

    private const array SELF_KEYS = ['email', 'firstName', 'lastName', 'language', 'confirmedAt', 'contacts', 'comments', 'account', 'registrations'];

    private const array PRIVATE = ['kind' => 'person', 'companyName' => null, 'vatId' => null];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    /** @var array{customer: string, person: string, account: ?string} */
    private array $carla;

    private string $admin;

    /** What another process does the moment the next export takes the lock of the customer. */
    private ?\Closure $meanwhile = null;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        $this->carla = self::customerWith(self::EMAIL);
        self::getContainer()->set('app.limiter_lock_factory', new LockFactory(new InterferingLockStore('customer-' . $this->carla['customer'], function (): void {
            [$change, $this->meanwhile] = [$this->meanwhile, null];

            if ($change instanceof \Closure) {
                $change();
            }
        })));
        $this->admin = self::staff('operator@example.org');
        self::signInAs($this->client, $this->admin);
        self::assertSame(200, self::customerSignIn($this->client, self::EMAIL)->getStatusCode());
    }

    public function testBothExportsHoldPersonAddressesAccountMailsAndComments(): void
    {
        $address = $this->address($this->carla['customer'], 'customer');
        self::db()->update('customer', ['default_billing_address_id' => $address], ['id' => $this->carla['customer']]);
        $this->contact('phone', '+49 2133 1', $this->carla['person']);
        $this->contact('email', 'invoices@example.org');
        $this->mail((string) $this->carla['account'], 'account-password-changed');
        self::db()->update('post_comment', ['author_name' => 'Nightingale of Dormagen'], ['id' => $this->comment($this->carla['person'], 'My own comment.')]);

        $response = $this->own();
        self::assertSame(200, $response->getStatusCode());
        $own = $response->toArray();
        self::assertSame(self::KEYS, array_keys($own));
        self::assertSame([self::PRIVATE, 1], [$own['customer'], \count($own['persons'])]);
        self::assertSame([['kind' => 'email', 'value' => 'invoices@example.org', 'label' => null]], $own['contacts']);
        self::assertSame([self::HOME + ['isDefaultBilling' => true, 'isDefaultShipping' => false]], $own['addresses']);
        $own = $own['persons'][0];
        self::assertSame(self::SELF_KEYS, array_keys($own));
        self::assertSame([self::EMAIL, 'Carla', 'Customer', 'en', null], \array_slice(array_values($own), 0, 5));
        self::assertSame([['kind' => 'phone', 'value' => '+49 2133 1', 'label' => null]], $own['contacts']);
        self::assertSame(['status', 'createdAt', 'invitedAt', 'confirmedAt', 'lastSignInAt', 'devices', 'messages'], array_keys($own['account']));
        self::assertSame(['active', '2031-03-01T10:00:00+00:00', null], \array_slice(array_values($own['account']), 0, 3));
        self::assertNotNull($own['account']['lastSignInAt']);
        self::assertSame([['label', 'createdAt', 'lastUsedAt', 'rememberedUntil']], array_map(array_keys(...), $own['account']['devices']));
        self::assertSame([['kind' => 'account-password-changed', 'sentAt' => '2031-03-01T10:00:00+00:00']], $own['account']['messages']);
        self::assertCount(1, $own['comments']);
        // The name stands under the comment, also one that was typed there and is in no profile.
        self::assertSame(['Nightingale of Dormagen', 'My own comment.'], [$own['comments'][0]['name'], $own['comments'][0]['text']]);

        $staff = $this->staffExport($this->carla['customer'])->toArray();
        self::assertSame(self::KEYS, array_keys($staff));
        $entered = ['source' => 'customer', 'sharedAt' => null, 'createdAt' => '2031-03-01T10:00:00+00:00', 'updatedAt' => '2031-03-01T10:00:00+00:00'];
        self::assertEquals(self::PRIVATE + $entered + ['status' => 'active', 'trashedAt' => null], $staff['customer']);
        self::assertSame(['isDefaultBilling' => true, 'isDefaultShipping' => false] + $entered, \array_slice($staff['addresses'][0], 10));
        self::assertSame([['kind' => 'email', 'value' => 'invoices@example.org', 'label' => null] + $entered], $staff['contacts']);
        $person = $staff['persons'][0];
        self::assertSame(['email', 'firstName', 'lastName', 'language', 'confirmedAt', 'function', 'source', 'sharedAt', 'createdAt', 'updatedAt', 'contacts', 'comments', 'account', 'registrations'], array_keys($person));
        self::assertNull($person['function']);
        self::assertSame($entered, array_intersect_key($person, $entered));
        self::assertSame([['kind' => 'phone', 'value' => '+49 2133 1', 'label' => null] + $entered], $person['contacts']);
        self::assertSame([$own['account'], $own['comments'], []], [$person['account'], $person['comments'], $person['registrations']]);
    }

    /** AK-31-39: what a person of a company gets, and that staff get all of it. */
    public function testAPersonOfACompanyExportsNothingOfTheCompanyNorOfAColleague(): void
    {
        $bruno = self::personBeside($this->carla['customer'], 'bruno@example.org', 'active');
        $this->address($this->carla['customer'], 'customer', ['street' => 'Book Street 7']);
        $this->contact('email', 'invoices@example.org');
        $this->contact('phone', '+49 2133 1', $this->carla['person']);
        $this->contact('mobile', '+49 170 2', $bruno['person']);
        $this->comment($this->carla['person'], 'By Carla.');
        $this->comment($bruno['person'], 'By Bruno.');

        $own = $this->own();
        self::assertSame(['customer', 'persons'], array_keys($own->toArray()));
        self::assertSame(['kind' => 'company', 'companyName' => 'Beside Ltd', 'vatId' => null], $own->toArray()['customer']);
        self::assertSame([[self::EMAIL], [['+49 2133 1']], [['By Carla.']]], [
            array_column($own->toArray()['persons'], 'email'),
            array_map(static fn (array $person): array => array_column($person['contacts'], 'value'), $own->toArray()['persons']),
            array_map(static fn (array $person): array => array_column($person['comments'], 'text'), $own->toArray()['persons']),
        ]);

        foreach (['Book Street 7', 'invoices@', 'bruno@', 'Bruno', '+49 170 2'] as $foreign) {
            self::assertStringNotContainsString($foreign, $own->getContent());
        }

        $staff = $this->staffExport($this->carla['customer'])->toArray();
        self::assertSame(self::KEYS, array_keys($staff));
        self::assertSame([self::EMAIL, 'bruno@example.org'], array_column($staff['persons'], 'email'));
        self::assertSame([['+49 2133 1'], ['+49 170 2']], array_map(static fn (array $person): array => array_column($person['contacts'], 'value'), $staff['persons']));
        self::assertSame([['By Carla.'], ['By Bruno.']], array_map(static fn (array $person): array => array_column($person['comments'], 'text'), $staff['persons']));
        self::assertSame(['active', 'active'], array_map(static fn (array $person): string => $person['account']['status'], $staff['persons']));
        self::assertSame([['invoices@example.org'], ['Book Street 7']], [array_column($staff['contacts'], 'value'), array_column($staff['addresses'], 'street')]);
    }

    /** #3050: one contact person asks what is kept. Nobody else of the company is in that file, and nothing of the company alone. */
    public function testStaffExportOneContactPersonWithoutTheColleaguesAndTheCompany(): void
    {
        $company = $this->carla['customer'];
        $bruno = self::personBeside($company, 'bruno@example.org', 'active');
        self::db()->update('customer_person', ['first_name' => 'Bruno', 'last_name' => 'Beside', 'job_function' => 'Canary function'], ['id' => $bruno['person']]);
        self::db()->update('customer_person', ['job_function' => 'Buying'], ['id' => $this->carla['person']]);
        self::db()->update('customer', ['vat_id' => 'DE123456789'], ['id' => $company]);
        $this->address($company, 'staff', ['company' => 'Beside Ltd', 'line2' => 'Canary gate']);
        $this->contact('phone', '+49 2133 1', $this->carla['person'], 'staff');
        $this->contact('mobile', '+49 170 2', $bruno['person']);
        $this->contact('email', 'invoices@example.org');
        $this->comment($this->carla['person'], 'By Carla.');
        $this->comment($bruno['person'], 'By the other one.');

        $response = $this->contactPersonExport($company, $this->carla['person']);
        self::assertSame(200, $response->getStatusCode());
        self::assertSame(['attachment; filename="contact-person.json"'], $response->getHeaders()['content-disposition']);
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $file = $response->toArray();
        self::assertSame([['customer', 'persons'], ['kind' => 'company']], [array_keys($file), $file['customer']]);
        // As the export of the whole company shows this person, without what staff typed and without the title of the post.
        $whole = $this->staffExport($company)->toArray()['persons'][0];
        $ofPerson = array_diff_key($whole, ['function' => true]);
        $ofPerson['contacts'] = array_map(static fn (array $one): array => array_diff_key($one, ['label' => true]), $whole['contacts']);
        $ofPerson['comments'] = array_map(static fn (array $one): array => array_diff_key($one, ['post' => true]), $whole['comments']);
        self::assertEquals([$ofPerson], $file['persons']);
        self::assertSame([self::EMAIL, 'active', ['+49 2133 1'], ['By Carla.']], [$file['persons'][0]['email'], $file['persons'][0]['account']['status'], array_column($file['persons'][0]['contacts'], 'value'), array_column($file['persons'][0]['comments'], 'text')]);

        foreach (['Bruno', 'bruno', 'Canary', 'Buying', 'Beside', 'Home Street', '+49 170', 'other one', 'invoices@', 'DE123456789', $this->carla['person'], $company] as $foreign) {
            self::assertStringNotContainsString($foreign, $response->getContent(), $foreign);
        }
        $other = self::customerWith('other@example.org');
        self::assertSame([404, 404], [$this->contactPersonExport($company, $other['person'])->getStatusCode(), $this->contactPersonExport($other['customer'], $this->carla['person'])->getStatusCode()]);
        // A private customer is its only person, so the file is the one of the customer.
        self::assertSame(self::KEYS, array_keys($this->contactPersonExport($other['customer'], $other['person'])->toArray()));
    }

    /** @return iterable<string, array{string, list<string>}> what staff type everywhere, and the numbers a colleague has */
    public static function typed(): iterable
    {
        yield 'a text' => ['\u{6f22}\u{5b57}', []];

        yield 'the name of the person' => ['Carla Customer', []];

        yield 'the names of two' => ['Carla and Bruno', []];

        yield 'an address of the colleague' => ['b.b@example.org', []];

        // Codex, round 4: the long number of the company holds the one of the colleague.
        yield 'a part of a long number' => ['+49 30 12345678', ['+49 30 12345678', '+49 30 12345678-9876543']];

        yield 'the same end in two cities' => ['040 12345678', ['+49 40 12345678', '+49 30 12345678']];
    }

    /**
     * R-31-130, #3060: whatever staff type in a free field of any record, nothing of it is in the file. The file is the same one
     * as before they typed, so no comparison of texts can have a say in it. The dialog lists all of it.
     *
     * @param list<string> $numbers
     */
    #[DataProvider('typed')]
    public function testNothingThatStaffTypeChangesTheFileOfOneContactPerson(string $text, array $numbers): void
    {
        ['customer' => $company, 'person' => $person] = $this->carla;
        $bruno = self::personBeside($company, 'b.b@example.org')['person'];
        self::db()->update('customer_person', ['first_name' => 'Bruno', 'last_name' => 'Beside'], ['id' => $bruno]);
        $this->contact('phone', '+49 30 5550101', $person, 'staff');
        $this->comment($person, 'Her own words.');
        self::sample(self::db(), 'customer_registration', ['email' => self::EMAIL, 'first_name' => '', 'last_name' => '', 'status' => 'trash', 'token_hash' => null]);

        foreach ($numbers as $number) {
            $this->contact('phone', $number, $bruno, 'staff');
            $this->contact('phone', $number);
        }
        $file = fn (): string => $this->contactPersonExport($company, $person)->getContent();
        $before = $file();
        self::assertStringContainsString('Her own words.', $before);

        // The company, both functions and labels, a post title, the name at a registration, every field of an address.
        self::db()->executeStatement('UPDATE customer SET company_name = ?, vat_id = ?', [$text, mb_substr($text, 0, 14)]);
        self::db()->executeStatement('UPDATE customer_person SET job_function = ?', [$text]);
        self::db()->executeStatement('UPDATE customer_contact SET label = ?', [$text]);
        self::db()->executeStatement('UPDATE post_comment SET post_title = ?', [$text]);
        self::db()->executeStatement('UPDATE customer_registration SET first_name = ?, last_name = ?', [$text, $text]);
        $this->address($company, 'staff', array_fill_keys(array_keys(array_diff_key(PostalAddress::LIMITS, ['firstName' => true, 'lastName' => true])), $text));
        $this->address($company, 'staff', ['line2' => $text]);
        $this->contact('email', 'office@example.net');

        self::assertSame($before, $file());

        if (str_starts_with($text, "\u{6f22}")) {
            self::assertDoesNotMatchRegularExpression('/\p{Han}/u', json_encode(json_decode($before, true, 32, \JSON_THROW_ON_ERROR), \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE));
        }
        $listed = $this->mentions('free');
        $labels = '+49 30 5550101, ' . $text;

        foreach ([['person', $text], ['contactDetail', $labels], ['company', $text], ['contactDetail', 'office@example.net'], ['registration', $text . ' ' . $text], ...array_map(static fn (string $number): array => ['contactDetail', $number . ', ' . $text], $numbers)] as $entry) {
            self::assertContains($entry, array_map(static fn (array $one): array => [$one['place'], $one['value']], $listed));
        }
        self::assertSame([true], array_column(array_filter($listed, static fn (array $one): bool => 'registration' === $one['place']), 'shared'), 'Nobody proved the mailbox, so the name can be anybody\'s.');
        self::assertCount(2, array_filter($listed, static fn (array $one): bool => 'address' === $one['place'] && str_contains($one['value'], $text)), 'Every address of the company.');
    }

    /** #3060: what may be somebody else's is marked. The mark decides nothing, also not whether an entry is listed. */
    public function testTheListMarksWhatMayAlsoHoldDataOfSomebodyElse(): void
    {
        $this->bruno();
        $company = $this->carla['customer'];
        self::db()->update('customer_person', ['job_function' => 'Assistant of Bruno'], ['id' => $this->carla['person']]);
        self::db()->executeStatement("UPDATE customer_person SET job_function = 'Boss of Carla' WHERE first_name = 'Bruno'");
        $this->address($company, 'staff', ['firstName' => '', 'lastName' => '', 'company' => 'Beside Ltd', 'street' => 'Office Street 1']);
        $this->address($company, 'staff', ['phone' => '0170/5550102', 'street' => 'Stray Street 7']);
        $listed = array_map(static fn (array $one): array => [$one['place'], $one['value'], $one['shared']], $this->mentions('free'));

        // First what names the person, then the rest of the company; of the colleague only what names the person.
        self::assertSame([
            ['address', 'Carla Customer, Stray Street 7, 41542, Dormagen, DE, 0170/5550102', true],
            ['person', 'Boss of Carla', true],
        ], \array_slice($listed, 0, 2));
        self::assertContains(['person', 'Assistant of Bruno', true], $listed);
        self::assertContains(['company', 'Beside Ltd', false], $listed);
        self::assertContains(['contactDetail', '+49 2133 5550100', true], $listed);
        self::assertContains(['address', 'Beside Ltd, Office Street 1, 41542, Dormagen, DE', false], $listed);
        self::assertStringNotContainsString('private@example.net', json_encode($listed, \JSON_THROW_ON_ERROR), 'What is kept of the colleague and does not name the person is not shown.');
    }

    /** #3060, round 3: staff confirmed one person, and somebody else has come in since. */
    #[TestWith([true])]
    #[TestWith([false])]
    public function testAFileIsOnlyMadeOfTheCustomerThatStaffSaw(bool $onePerson): void
    {
        ['customer' => $customer, 'person' => $person] = $this->carla;
        self::db()->update('customer', ['kind' => 'company', 'company_name' => 'Beside Ltd'], ['id' => $customer]);
        $people = self::getContainer()->get(ManagePeople::class);
        $seen = $people->one($customer)->customer->revision;
        $path = '/api/admin/' . ($onePerson ? 'customer-records/' . $customer . '/persons/' . $person : 'customers/' . $customer) . '/export?scope=' . ($onePerson ? 'contact_person' : 'company') . '&version=';
        $windows = static fn (): array => TableSnapshot::table(self::db(), 'rate_limit_states');
        $before = $windows();
        $refuse = function (int $version, int $current) use ($path, $windows, $before): void {
            $refused = $this->client->request('GET', $path . $version);
            self::assertSame([409, 'version_conflict', $current], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->toArray(false)['currentVersion']]);
            self::assertStringNotContainsString('Carla', $refused->getContent(false));
            self::assertSame($before, $windows(), 'The window is not spent.');
        };
        // A colleague adds somebody while the question is on the screen.
        $people->addContactPerson($this->admin, new CustomerId($customer), ['version' => $seen, 'firstName' => 'Bruno', 'lastName' => 'Beside']);
        $refuse($seen, $seen + 1);
        // And once more after the confirmation, while the request waits for the lock.
        $this->meanwhile = static function () use ($customer): void {
            self::personBeside($customer, 'third@example.org');
            self::db()->executeStatement('UPDATE customer SET revision = revision + 1 WHERE id = ?', [$customer]);
        };
        $refuse($seen + 1, $seen + 2);
        self::assertNull($this->meanwhile);

        $again = $this->client->request('GET', $path . ($seen + 2));
        self::assertSame([200, $onePerson ? 1 : 3], [$again->getStatusCode(), \count($again->toArray()['persons'])]);

        foreach ([str_replace('&version=', '', $path), $path . '0', $path . '-1', $path . 'x', $path, str_replace('version=', 'version[]=', $path) . '1'] as $none) {
            $refused = $this->client->request('GET', $none);
            self::assertSame(400, $refused->getStatusCode(), 'Without a version there is no file, never one that nobody checked.');
            self::assertStringNotContainsString('Carla', $refused->getContent(false));
        }
    }

    /**
     * #3050, round 5: a description belongs to a kind of customer. Whoever confirmed one of them gets no file that another one
     * describes, also when the version they name is the present one.
     */
    #[TestWith(['company', true])]
    #[TestWith(['company', false])]
    #[TestWith(['person', true])]
    #[TestWith(['person', false])]
    public function testAFileIsOnlyMadeInTheScopeThatStaffConfirmed(string $seen, bool $onePerson): void
    {
        ['customer' => $customer, 'person' => $person] = $this->carla;
        $path = '/api/admin/' . ($onePerson ? 'customer-records/' . $customer . '/persons/' . $person : 'customers/' . $customer) . '/export?version=';
        $export = fn (string $scope): ResponseInterface => $this->client->request('GET', $path . $this->version($customer) . $scope);
        $people = self::getContainer()->get(ManagePeople::class);
        $this->address($customer, 'staff', ['street' => 'Canary street']);

        if ('company' === $seen) {
            $people->edit($this->admin, $customer, ['version' => 1, 'kind' => 'company', 'companyName' => 'Beside Ltd']);
        }
        $confirmed = 'person' === $seen ? 'person' : ($onePerson ? 'contact_person' : 'company');
        self::assertSame(200, $export('&scope=' . $confirmed)->getStatusCode());
        $windows = static fn (): array => TableSnapshot::table(self::db(), 'rate_limit_states');
        $before = $windows();

        // A colleague changes the kind, and the screen takes the new version with the description of before.
        $people->edit($this->admin, $customer, ['version' => $this->version($customer)] + ('company' === $seen ? ['kind' => 'person'] : ['kind' => 'company', 'companyName' => 'Beside Ltd']));
        $refused = $export('&scope=' . $confirmed);
        self::assertSame([409, 'version_conflict', $this->version($customer)], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->toArray(false)['currentVersion']]);
        self::assertDoesNotMatchRegularExpression('/Carla|Canary/', $refused->getContent(false));

        foreach (['', '&scope=', '&scope=everything', '&scope[]=' . $confirmed] as $none) {
            self::assertSame(400, $export($none)->getStatusCode(), 'Nobody said what they confirmed: ' . $none);
        }
        self::assertSame($before, $windows(), 'The window is not spent.');
        self::assertSame(200, $export('&scope=' . ('company' === $seen ? 'person' : ($onePerson ? 'contact_person' : 'company')))->getStatusCode());
    }

    /**
     * R-31-132, #3050, round 5: staff are told to copy what the dialog lists. So nothing of a former holder of the address is in
     * the file and nothing in the list, and both say how much stayed out. The removal still finds all of it.
     */
    public function testWhatAFormerHolderLeftIsNeitherInTheFileNorInTheListBesideIt(): void
    {
        ['customer' => $company, 'person' => $person] = $this->carla;
        $bruno = self::personBeside($company, 'bruno@example.org')['person'];
        self::db()->update('customer_person', ['job_function' => 'Buying', 'held_since' => '2031-03-02 10:00:00'], ['id' => $person]);
        self::db()->update('customer', ['company_name' => 'Beside Ltd'], ['id' => $company]);

        foreach (['canary' => '2031-03-02 10:00:00', 'later' => '2031-03-02 10:00:01'] as $when => $at) {
            $rows = [
                'customer_contact' => [$this->contact('phone', $when . ' own +49 30 5550' . ('canary' === $when ? '111' : '222'), $person, 'staff'), $this->contact('email', $when . '-office@example.net', null, 'staff'), $this->contact('phone', $when . ' desk of Carla', $bruno, 'staff')],
                'customer_address' => [$this->address($company, 'staff', ['street' => $when . ' street'])],
            ];

            foreach ($rows as $table => $ids) {
                foreach ($ids as $id) {
                    self::db()->update($table, ['created_at' => $at, 'updated_at' => self::TOUCHED] + ('customer_contact' === $table ? ['label' => $when . ' label'] : []), ['id' => $id]);
                }
            }
            self::sample(self::db(), 'customer_registration', ['email' => self::EMAIL, 'first_name' => $when, 'last_name' => 'Name', 'pending_since' => self::TOUCHED, 'created_at' => $at, 'status' => 'trash', 'token_hash' => null]);
        }
        // Only the number of the former holder leads to this one, and it is newer than the correction.
        self::db()->update('customer_contact', ['created_at' => '2031-03-03 10:00:00'], ['id' => $this->contact('phone', '030 5550111', $bruno, 'staff')]);
        // A function has no date of its own, so it is as old as the colleague.
        self::db()->update('customer_person', ['job_function' => 'canary boss of Carla', 'created_at' => '2031-03-01 10:00:00', 'updated_at' => self::TOUCHED], ['id' => $bruno]);
        self::db()->update('customer_person', ['job_function' => 'Later help of Carla', 'created_at' => '2031-03-03 10:00:00'], ['id' => self::personBeside($company, 'dora@example.org')['person']]);

        $file = $this->contactPersonExport($company, $person);
        self::assertStringNotContainsString('canary', $file->getContent());
        self::assertSame(['later own +49 30 5550222'], array_column($file->toArray()['persons'][0]['contacts'], 'value'));
        $answer = $this->client->request('GET', '/api/admin/customer-records/' . $company . '/persons/' . $person . '/mentions')->toArray();
        $listed = array_column($answer['free'], 'value');
        self::assertSame([], preg_grep('/canary|5550111/i', $listed));

        self::assertEqualsCanonicalizing(['Buying', 'Beside Ltd', 'later own +49 30 5550222, later label', 'later-office@example.net, later label', 'later desk of Carla, later label', 'Carla Customer, later street, 41542, Dormagen, DE', 'later Name', 'Later help of Carla'], $listed);
        self::assertSame(['before' => '2031-03-02T10:00:00+00:00', 'records' => 7], $answer['leftOut']);
        $named = implode("\n", array_column($answer['items'], 'value'));

        foreach (['canary desk of Carla', '030 5550111', 'canary boss of Carla'] as $found) {
            self::assertStringContainsString($found, $named, 'The removal has to find what is left of everybody.');
        }

        self::db()->update('customer_person', ['held_since' => null], ['id' => $person]);
        $all = $this->client->request('GET', '/api/admin/customer-records/' . $company . '/persons/' . $person . '/mentions')->toArray();
        self::assertSame([null, 7 + \count($listed)], [$all['leftOut'], \count($all['free'])]);
    }

    /**
     * #3050, round 6: a new label, a corrected street and the removal of a colleague leave the old number and the old address where
     * they are, so what was made before the present address stays out whoever touches it. What staff enter anew is in.
     */
    public function testWhatIsOlderThanTheAddressStaysOutAlsoWhenSomebodyChangesItLater(): void
    {
        ['customer' => $customer, 'person' => $person] = $this->carla;
        $id = new CustomerId($customer);
        $bruno = self::personBeside($customer, 'bruno@example.org')['person'];
        self::db()->update('customer', ['company_name' => 'Beside Ltd'], ['id' => $customer]);
        self::db()->update('customer_person', ['first_name' => 'Bruno', 'last_name' => 'Beside'], ['id' => $bruno]);
        $number = $this->contact('phone', '+49 30 5550111', $person, 'staff');
        $theirs = $this->address($customer, 'staff', ['firstName' => 'Bruno', 'lastName' => 'Beside', 'street' => 'canary street']);
        $corrected = $this->address($customer, 'staff', ['street' => 'canary lane']);

        foreach (['customer_contact', 'customer_address'] as $table) {
            self::db()->executeStatement('UPDATE ' . $table . " SET created_at = '2020-01-01 10:00:00', updated_at = '2020-01-01 10:00:00'");
        }
        self::db()->update('customer_person', ['held_since' => '2020-01-02 10:00:00'], ['id' => $person]);
        $version = fn (): int => $this->version($customer);
        $addresses = self::getContainer()->get(CustomerAddresses::class);
        $contacts = self::getContainer()->get(ManageContacts::class);
        $contacts->change($id, $number, Viewer::Staff, $this->admin, ['version' => $version(), 'label' => 'New label']);
        $addresses->change($id, $corrected, Viewer::Staff, $this->admin, ['version' => $version(), 'street' => 'canary avenue']);
        self::getContainer()->get(ManagePeople::class)->erasePerson($this->admin, $customer, $bruno, $version());
        $contacts->add($id, Viewer::Staff, $this->admin, ['version' => $version(), 'personId' => $person, 'kind' => 'phone', 'value' => '+49 30 5550222', 'label' => 'Entered anew']);
        $addresses->add($id, Viewer::Staff, $this->admin, ['version' => $version(), 'street' => 'New street'] + self::HOME);
        $touched = [self::db()->fetchOne('SELECT updated_at FROM customer_contact WHERE id = ?', [$number]), ...self::db()->fetchFirstColumn('SELECT updated_at FROM customer_address WHERE id IN (?, ?)', [$theirs, $corrected])];
        self::assertGreaterThan('2020-01-02 10:00:00', min($touched), 'All three were changed after the correction.');

        $file = $this->contactPersonExport($customer, $person);
        self::assertSame([['+49 30 5550222'], 1], [array_column($file->toArray()['persons'][0]['contacts'], 'value'), $file->toArray()['leftOut']['records']]);
        $answer = $this->client->request('GET', '/api/admin/customer-records/' . $customer . '/persons/' . $person . '/mentions')->toArray();
        self::assertEqualsCanonicalizing(['+49 30 5550222, Entered anew', 'Beside Ltd', 'Carla Customer, New street, 41542, Dormagen, DE'], array_column($answer['free'], 'value'));
        self::assertSame(['before' => '2020-01-02T10:00:00+00:00', 'records' => 3], $answer['leftOut']);

        // The same for the file of the customer, once the company has become a private one.
        self::getContainer()->get(ManagePeople::class)->edit($this->admin, $customer, ['version' => $version(), 'kind' => 'person']);
        $file = $this->staffExport($customer);
        self::assertDoesNotMatchRegularExpression('/canary|5550111/', $file->getContent());
        self::assertSame([['New street'], ['+49 30 5550222'], 3], [array_column($file->toArray()['addresses'], 'street'), array_column($file->toArray()['persons'][0]['contacts'], 'value'), $file->toArray()['leftOut']['records']]);
    }

    /**
     * An account that waits for its password stays when staff correct the address. It is the person's, but when it was opened and
     * who was invited then is about the former address; a mail counts from the moment it was asked for, not when it went out.
     */
    public function testTheAccountStaysWithoutTheDatesFromBeforeTheAddress(): void
    {
        $account = (string) $this->carla['account'];
        self::db()->update('customer_account', ['created_at' => '2031-03-01 10:00:00', 'invited_at' => '2031-03-02 10:00:00', 'confirmed_at' => '2031-03-03 10:00:00', 'last_login_at' => '2031-03-04 10:00:00'], ['id' => $account]);
        $this->mail($account, 'account-reactivated');
        self::db()->update('mail_intent', ['created_at' => '2031-03-01 10:00:00', 'accepted_at' => self::TOUCHED], ['account_owner_id' => $account]);
        $read = fn (): array => $this->staffExport($this->carla['customer'])->toArray();
        self::assertSame(['active', '2031-03-01T10:00:00+00:00', '2031-03-02T10:00:00+00:00'], \array_slice(array_values($read()['persons'][0]['account']), 0, 3));

        self::db()->update('customer_person', ['held_since' => '2031-03-02 10:00:00'], ['id' => $this->carla['person']]);

        foreach ([$read(), $this->own()->toArray()] as $file) {
            self::assertSame(['status' => 'active', 'createdAt' => null, 'invitedAt' => null, 'confirmedAt' => '2031-03-03T10:00:00+00:00', 'lastSignInAt' => '2031-03-04T10:00:00+00:00', 'messages' => []], array_diff_key($file['persons'][0]['account'], ['devices' => true]));
        }
        self::assertSame(1, $read()['leftOut']['records']);
    }

    /** The times have whole seconds: what has the very moment of the correction can have been written before it (R-31-132). */
    #[DataProvider('handedOut')]
    public function testWhatHasTheMomentOfTheCorrectionStaysOutAndCounts(bool $company): void
    {
        ['customer' => $customer, 'person' => $person] = $this->carla;

        if ($company) {
            self::personBeside($customer, 'bruno@example.org');
        }

        foreach (['2031-03-01 10:00:00' => 'canary', '2031-03-01 10:00:01' => 'later'] as $at => $text) {
            self::db()->update('customer_address', ['created_at' => $at, 'updated_at' => self::TOUCHED], ['id' => $this->address($customer, 'staff', ['street' => $text . ' street'])]);
            self::db()->update('customer_contact', ['created_at' => $at, 'updated_at' => self::TOUCHED], ['id' => $this->contact('phone', $text . ' number', $person, 'staff')]);
        }
        self::db()->update('customer_person', ['held_since' => '2031-03-01 10:00:00'], ['id' => $person]);
        $file = $company ? $this->contactPersonExport($customer, $person) : $this->staffExport($customer);

        self::assertStringNotContainsString('canary', $file->getContent());
        self::assertSame([$company ? [] : ['later street'], ['later number'], $company ? 1 : 2], [array_column($file->toArray()['addresses'] ?? [], 'street'), array_column($file->toArray()['persons'][0]['contacts'], 'value'), $file->toArray()['leftOut']['records']]);
    }

    /** @return iterable<string, array{bool}> */
    public static function handedOut(): iterable
    {
        yield 'a contact person of a company' => [true];

        yield 'a private customer' => [false];
    }

    /**
     * R-31-132, #3050: staff corrected the address, so the mailbox can have another reader. What was kept before is not in a file
     * that is handed to a person, and the file says how much that is. The file of a whole company stays complete.
     */
    #[DataProvider('handedOut')]
    public function testAFileForOnePersonLeavesOutWhatIsOlderThanTheAddressAndSaysSo(bool $company): void
    {
        ['customer' => $customer, 'person' => $person] = $this->carla;

        if ($company) {
            self::personBeside($customer, 'bruno@example.org');
        }
        $export = fn (): ResponseInterface => $company ? $this->contactPersonExport($customer, $person) : $this->staffExport($customer);
        [$texts, $typed] = [[], []];

        foreach (['canary' => '2031-03-01 10:00:00', 'later' => '2031-03-03 10:00:00'] as $when => $at) {
            $address = $this->address($customer, 'staff', ['street' => $when . ' street']);
            self::db()->update('customer_address', ['created_at' => $at, 'updated_at' => self::TOUCHED], ['id' => $address]);
            $contact = $this->contact('phone', $when . ' number', $person, 'staff');
            self::db()->update('customer_contact', ['created_at' => $at, 'updated_at' => self::TOUCHED], ['id' => $contact]);
            self::db()->update('post_comment', ['created_at' => $at], ['id' => $this->comment($person, $when . ' comment')]);
            self::sample(self::db(), 'customer_registration', ['email' => self::EMAIL, 'first_name' => $when . ' name', 'pending_since' => self::TOUCHED, 'created_at' => $at, 'status' => 'trash', 'token_hash' => null]);
            $this->mail((string) $this->carla['account'], 'canary' === $when ? 'account-password-changed' : 'account-reactivated');
            self::db()->update('mail_intent', ['created_at' => $at, 'accepted_at' => self::TOUCHED], ['occasion' => 'canary' === $when ? 'account-password-changed' : 'account-reactivated']);
            $typed[$when] = [$when . ' street', $when . ' name'];
            $texts[$when] = [...($company ? [] : $typed[$when]), $when . ' number', $when . ' comment', 'canary' === $when ? 'account-password-changed' : 'account-reactivated'];
        }
        $before = $export();
        self::assertArrayNotHasKey('leftOut', $before->toArray());

        foreach ([...$texts['canary'], ...$texts['later']] as $text) {
            self::assertStringContainsString($text, $before->getContent(), 'The person has had this address since ever.');
        }
        self::db()->update('customer_person', ['held_since' => '2031-03-02 10:00:00'], ['id' => $person]);
        $after = $export();

        foreach ($texts['later'] as $text) {
            self::assertStringContainsString($text, $after->getContent());
        }

        foreach ($texts['canary'] as $text) {
            self::assertStringNotContainsString($text, $after->getContent());
        }
        self::assertSame(['2031-03-02T10:00:00+00:00', $company ? 4 : 5], [$after->toArray()['leftOut']['before'], $after->toArray()['leftOut']['records']]);

        if ($company) {
            $whole = $this->staffExport($customer);
            self::assertArrayNotHasKey('leftOut', $whole->toArray());

            foreach ([...$texts['canary'], ...$texts['later'], ...$typed['canary'], ...$typed['later']] as $text) {
                self::assertStringContainsString($text, $whole->getContent());
            }
        }
    }

    /** Right, session, window, log and modules count as for the export of the customer. */
    public function testTheExportOfOneContactPersonFollowsTheRulesOfTheCustomerExport(): void
    {
        self::personBeside($this->carla['customer'], 'bruno@example.org');
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $ids = ['customerId' => $this->carla['customer'], 'personId' => $this->carla['person']];
        $logged = static fn (): array => array_values(array_filter(array_map(static fn (LogRecord $record): array => $record->context, $handler->getRecords()), static fn (array $context): bool => 'customer_exported' === ($context['event'] ?? null)));
        $export = fn (): ResponseInterface => $this->contactPersonExport($this->carla['customer'], $this->carla['person']);
        $this->meanwhile = static fn (): int|string => self::db()->executeStatement("UPDATE app_user SET profiles = '[\"" . Profile::Editorial->value . "\"]' WHERE email = 'operator@example.org'");
        $refused = $export();
        self::assertSame(403, $refused->getStatusCode());
        self::assertStringNotContainsString('Carla', $refused->getContent(false));
        self::assertSame([['event' => 'customer_exported', 'result' => 'failure', 'actorId' => $this->admin] + $ids], $logged());

        self::signInAs($this->client, $second = self::staff('second@example.org'));
        self::customerAreaOn(false);
        self::getContainer()->get(ModuleStates::class)->save(ModuleRegistry::CUSTOMERS, false);
        self::assertSame(200, $this->client->request('GET', '/api/admin/customer-records/' . $this->carla['customer'] . '/persons')->getStatusCode(), 'Whoever may export a person sees whom to choose.');

        for ($count = 0; $count < 5; ++$count) {
            self::assertSame(200, $export()->getStatusCode());
            self::assertSame([['event' => 'customer_exported', 'result' => 'success', 'actorId' => $second] + $ids], $logged());
        }
        $spent = $export();
        self::assertSame(429, $spent->getStatusCode());
        self::assertGreaterThan(0, (int) $spent->getHeaders(false)['retry-after'][0]);
        self::assertSame(429, $this->staffExport($this->carla['customer'])->getStatusCode(), 'One window for both.');

        self::signInAs($this->client, self::staff('editor@example.org', profiles: [Profile::Editorial]));
        self::assertSame(403, $export()->getStatusCode());
    }

    /** A registration whose days are over has ended, also before the daily task gets to it (plan 31, section 8). */
    public function testARegistrationPastItsDaysHasEndedInBothExports(): void
    {
        self::sample(self::db(), 'customer_registration', ['email' => self::EMAIL, 'pending_email' => self::EMAIL, 'status' => 'pending']);
        $now = self::getContainer()->get(Clock::class)->now();

        foreach (['pending' => Registration::PENDING_DAYS - 1, 'ended' => Registration::PENDING_DAYS + 1] as $status => $days) {
            self::db()->executeStatement('UPDATE customer_registration SET pending_since = ?', [$now->modify('-' . $days . ' days')->format('Y-m-d H:i:s')]);

            foreach ([$this->own(), $this->staffExport($this->carla['customer'])] as $export) {
                self::assertSame([$status], array_column($export->toArray()['persons'][0]['registrations'], 'status'), $days . ' days');
            }
        }
    }

    /** What was typed in with the address goes with the customer, so it is in the export too; who ended one is not told. */
    public function testBothExportsHoldTheRegistrationsOfTheAddress(): void
    {
        $registration = ['email' => self::EMAIL, 'locale' => 'de', 'pending_since' => '2031-03-01 10:00:00', 'created_at' => '2031-02-01 10:00:00'];
        self::sample(self::db(), 'customer_registration', $registration + ['first_name' => 'Typed', 'last_name' => 'In', 'status' => 'trash', 'token_hash' => null]);
        self::sample(self::db(), 'customer_registration', ['email' => 'other@example.org', 'first_name' => 'Somebody', 'status' => 'trash', 'token_hash' => null] + $registration);
        $rows = [['firstName' => 'Typed', 'lastName' => 'In', 'locale' => 'de', 'createdAt' => '2031-02-01T10:00:00+00:00', 'status' => 'ended']];

        self::assertSame($rows, $this->own()->toArray()['persons'][0]['registrations']);
        self::assertSame($rows, $this->staffExport($this->carla['customer'])->toArray()['persons'][0]['registrations']);
    }

    public function testTheAnswersAreDownloadsThatNobodyMayStore(): void
    {
        foreach (['account.json' => $this->own(), 'customer.json' => $this->staffExport($this->carla['customer'])] as $file => $response) {
            $headers = $response->getHeaders();
            self::assertSame(['attachment; filename="' . $file . '"'], $headers['content-disposition']);
            self::assertSame('application/json', $headers['content-type'][0]);
            self::assertStringContainsString('no-store', $headers['cache-control'][0]);
            self::assertStringContainsString('private', $headers['cache-control'][0]);
            self::assertSame(['nosniff'], $headers['x-content-type-options']);
            self::assertSame(['no'], $headers['x-accel-buffering'] ?? null, $file);
        }
    }

    public function testNobodyExportsAnotherCustomer(): void
    {
        $other = self::customerWith('other@example.org', lastName: 'Otherwise');
        $own = $this->own()->getContent();
        $asked = $this->client->request('GET', '/api/customer/export?id=' . $other['customer'] . '&email=other@example.org&customerId=' . $other['customer'] . '&personId=' . $other['person'], ['headers' => ['X-Customer' => $other['customer']]]);
        self::assertSame($own, $asked->getContent(), 'No query and no header names another customer.');
        self::assertStringNotContainsString('Otherwise', $own);
        self::assertSame(404, $this->client->request('GET', '/api/customer/export/' . $other['customer'])->getStatusCode());
        self::assertSame(404, $this->staffExport(Uuid::v7()->toRfc4122())->getStatusCode());
        self::assertSame(404, $this->staffExport($this->admin)->getStatusCode(), 'A staff account is no customer.');

        // One session at a time: neither counts for the other area.
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $jar->clear();
        self::assertSame([401, 401], [$this->own()->getStatusCode(), $this->staffExport($other['customer'])->getStatusCode()]);
        self::signInAs($this->client, $this->admin);
        self::assertSame(401, $this->own()->getStatusCode());
        $jar->clear();
        self::assertSame(200, self::customerSignIn($this->client, self::EMAIL)->getStatusCode());
        self::assertSame(401, $this->staffExport($this->carla['customer'])->getStatusCode());
        $jar->clear();
        self::signInAs($this->client, self::staff('editor@example.org', profiles: [Profile::Editorial]));
        self::assertSame(403, $this->staffExport($this->carla['customer'])->getStatusCode());
    }

    /** The bytes decide: a missing key, a count or a date would tell the customer that staff keep something. */
    public function testHiddenDataLeavesNoTraceInTheSelfExport(): void
    {
        $visible = $this->address($this->carla['customer'], 'customer');
        $id = ['id' => $this->carla['customer']];
        self::db()->update('customer', ['default_shipping_address_id' => $visible], $id);
        self::db()->update('customer_person', ['first_name' => null, 'last_name' => null], ['id' => $this->carla['person']]);
        $before = $this->own()->getContent();
        self::assertSame(self::KEYS, array_keys($this->own()->toArray()));

        // Staff make a company of the customer and keep all of it to themselves: the file stays the one of a private customer.
        $hidden = $this->address($this->carla['customer'], 'staff', ['street' => 'Canary Street 9']);
        $phone = $this->contact('phone', '+49 999', $this->carla['person'], 'staff');
        $office = $this->contact('email', 'canary-office@example.org', null, 'staff');
        self::db()->update('customer', ['kind' => 'company', 'company_name' => 'Canary Ltd', 'vat_id' => 'DE123456789', 'source' => 'staff', 'default_billing_address_id' => $hidden, 'revision' => 7, 'updated_at' => '2031-03-02 10:00:00'], $id);
        self::db()->update('customer_person', ['first_name' => 'Canary', 'last_name' => 'Hidden', 'profile_source' => 'staff', 'updated_at' => '2031-03-02 10:00:00'], ['id' => $this->carla['person']]);
        self::assertSame($before, $this->own()->getContent());

        $staff = $this->staffExport($this->carla['customer'])->toArray();
        self::assertSame(['company', 'Canary Ltd', 'DE123456789', 'staff', null], [$staff['customer']['kind'], $staff['customer']['companyName'], $staff['customer']['vatId'], $staff['customer']['source'], $staff['customer']['sharedAt']]);
        self::assertSame(['Canary', 'Hidden', 'staff', null], [$staff['persons'][0]['firstName'], $staff['persons'][0]['lastName'], $staff['persons'][0]['source'], $staff['persons'][0]['sharedAt']]);
        self::assertSame([['+49 999', 'staff'], ['canary-office@example.org', 'staff']], [[$staff['persons'][0]['contacts'][0]['value'], $staff['persons'][0]['contacts'][0]['source']], [$staff['contacts'][0]['value'], $staff['contacts'][0]['source']]]);
        self::assertSame(['Home Street 1', 'Canary Street 9'], array_column($staff['addresses'], 'street'));
        self::assertSame([['customer', false], ['staff', true]], array_map(static fn (array $row): array => [$row['source'], $row['isDefaultBilling']], $staff['addresses']));

        // The name, the addresses and the contact details are shared, the company is not: still a private customer.
        self::db()->executeStatement('UPDATE customer_contact SET shared_at = ? WHERE id IN (?, ?)', ['2031-03-02 10:00:00', $phone, $office]);
        self::assertSame(200, $this->share(['revision' => 7, 'personIds' => [$this->carla['person']], 'company' => false, 'contactIds' => [], 'addressIds' => [$hidden]])->getStatusCode());
        $after = $this->own()->toArray();
        self::assertSame([self::KEYS, self::PRIVATE], [array_keys($after), $after['customer']]);
        self::assertSame(['Canary', 'Hidden', ['+49 999']], [$after['persons'][0]['firstName'], $after['persons'][0]['lastName'], array_column($after['persons'][0]['contacts'], 'value')]);
        self::assertSame([['Home Street 1', 'Canary Street 9'], ['canary-office@example.org']], [array_column($after['addresses'], 'street'), array_column($after['contacts'], 'value')]);
        self::assertSame(self::SELF_KEYS, array_keys($after['persons'][0]), 'Shared data comes without who entered it.');

        self::assertSame(200, $this->share(['revision' => 8, 'personIds' => [], 'company' => true, 'contactIds' => [], 'addressIds' => []])->getStatusCode());
        $company = $this->own()->toArray();
        self::assertSame([['customer', 'persons'], 'Canary Ltd'], [array_keys($company), $company['customer']['companyName']], 'With the company shared it is the file of a person of a company.');
    }

    public function testNeitherExportHoldsASecretOrAnId(): void
    {
        $address = $this->address($this->carla['customer'], 'customer');
        $contact = $this->contact('phone', '+49 2133 1', $this->carla['person']);
        $account = (string) $this->carla['account'];
        $link = self::sample(self::db(), 'invitation', ['user_id' => $account, 'entry' => 'account', 'purpose' => 'email-change', 'new_email' => 'wished-canary@example.org', 'consumed_at' => null, 'revoked_at' => null]);
        $reset = self::sample(self::db(), 'password_reset_request', ['user_id' => $account, 'entry' => 'account']);
        // The change waits for its link: its mail would tell whether the wished address was free.
        $this->mail($account, 'account-email-change', (string) $link['id']);
        $comment = $this->comment($this->carla['person'], 'My own comment.');
        $device = self::db()->fetchAssociative('SELECT * FROM remember_device WHERE user_id = ?', [$account]);
        self::assertIsArray($device);
        $secrets = [
            $this->carla['customer'], $this->carla['person'], $contact, $account, $address, $comment, $this->admin, 'wished-canary', 'account-email-change',
            (string) self::db()->fetchOne('SELECT password_hash FROM customer_account WHERE id = ?', [$account]),
            ...array_values(array_filter([...$link, ...$reset, ...$device], static fn (mixed $value): bool => \is_string($value) && \strlen($value) >= 32)),
        ];

        foreach (['self' => $this->own(), 'staff' => $this->staffExport($this->carla['customer'])] as $kind => $response) {
            $body = $response->getContent();

            foreach ($secrets as $secret) {
                self::assertNotSame('', $secret);
                self::assertStringNotContainsString($secret, $body, $kind);
            }

            foreach (['version', 'Version', '"id"', 'hash', 'token', 'accountId', 'personId', 'customerId', 'revision'] as $name) {
                self::assertStringNotContainsString($name, $body, $kind . ' ' . $name);
            }
        }
    }

    /** @return iterable<string, array{string}> */
    public static function endings(): iterable
    {
        yield 'staff deactivate the account' => ["UPDATE customer_account SET status = 'deactivated'"];

        yield 'a new address, a new password or staff end the sessions' => ['UPDATE customer_account SET security_version = security_version + 1'];

        yield 'the person belongs to another customer' => ["UPDATE customer_person SET customer_id = (SELECT o.customer_id FROM (SELECT customer_id FROM customer_person WHERE email = 'other@example.org') o) WHERE email = '" . self::EMAIL . "'"];

        yield 'the account is gone' => ['DELETE FROM customer_account'];
    }

    /** R-31-57, R-31-58: the firewall let the request in, and the session ends before the lock is there. */
    #[DataProvider('endings')]
    public function testAnExportOnItsWayWhenTheSessionEndsHoldsNothing(string $ending): void
    {
        self::customerWith('other@example.org', null);
        $this->meanwhile = static fn (): int|string => self::db()->executeStatement($ending);
        $refused = $this->own();

        self::assertNull($this->meanwhile, 'The ending came while the export was under way.');
        self::assertSame([401, 'sign_in_required'], [$refused->getStatusCode(), $refused->toArray(false)['code'] ?? null]);
        self::assertStringNotContainsString('Carla', $refused->getContent(false));
    }

    /** @return iterable<string, array{0: string, 1: int, 2?: bool}> what happens meanwhile, the answer, and whether the customer is a company with a colleague */
    public static function staffEndings(): iterable
    {
        yield 'the right is taken away' => ["UPDATE app_user SET profiles = '[\"" . Profile::Editorial->value . "\"]' WHERE email = 'operator@example.org'", 403];

        yield 'the account is deactivated' => ["UPDATE app_user SET status = 'deactivated' WHERE email = 'operator@example.org'", 401];

        yield 'the sessions are ended' => ["UPDATE app_user SET security_version = security_version + 1 WHERE email = 'operator@example.org'", 401];

        yield 'the right is taken away, a company with two persons' => ["UPDATE app_user SET profiles = '[\"" . Profile::Editorial->value . "\"]' WHERE email = 'operator@example.org'", 403, true];
    }

    /** The file holds everything about a person, so the right counts at the lock and not only when the request came in. */
    #[DataProvider('staffEndings')]
    public function testAStaffExportOnItsWayWhenTheRightEndsHoldsNothing(string $ending, int $status, bool $company = false): void
    {
        if ($company) {
            self::personBeside($this->carla['customer'], 'bruno@example.org', 'active');
        }
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $handler->clear();
        $windows = static fn (): array => TableSnapshot::table(self::db(), 'rate_limit_states');
        $before = $windows();
        $this->meanwhile = static fn (): int|string => self::db()->executeStatement($ending);
        $refused = $this->staffExport($this->carla['customer']);

        self::assertNull($this->meanwhile, 'The ending came while the export was under way.');
        self::assertSame($status, $refused->getStatusCode());
        self::assertStringNotContainsString('Carla', $refused->getContent(false));
        self::assertStringNotContainsString(self::EMAIL, $refused->getContent(false));
        self::assertStringNotContainsString('Beside Ltd', $refused->getContent(false));
        self::assertSame($before, $windows(), 'The window is not spent.');
        $events = array_values(array_filter(array_map(static fn (LogRecord $record): array => $record->context, $handler->getRecords()), static fn (array $context): bool => 'customer_exported' === ($context['event'] ?? null)));
        self::assertSame([['event' => 'customer_exported', 'result' => 'failure', 'actorId' => $this->admin, 'customerId' => $this->carla['customer']]], $events);

        self::signInAs($this->client, self::staff('second@example.org'));
        self::assertSame(200, $this->staffExport($this->carla['customer'])->getStatusCode());
        self::assertNotSame($before, $windows(), 'An export that goes out spends one.');
    }

    public function testTheWindowBelongsToTheActingAccount(): void
    {
        for ($count = 0; $count < 5; ++$count) {
            self::assertSame(200, $this->own()->getStatusCode());
            self::assertSame(200, $this->staffExport($this->carla['customer'])->getStatusCode());
        }

        foreach ([$this->own(), $this->staffExport($this->carla['customer'])] as $spent) {
            self::assertSame(429, $spent->getStatusCode());
            self::assertGreaterThan(0, (int) $spent->getHeaders(false)['retry-after'][0]);
        }
        // Nobody else pays: another staff member exports the same customer, another customer their own data.
        self::signInAs($this->client, self::staff('second@example.org'));
        self::assertSame(200, $this->staffExport($this->carla['customer'])->getStatusCode());
        self::customerWith('other@example.org');
        self::assertSame(200, self::customerSignIn($this->client, 'other@example.org')->getStatusCode());
        self::assertSame(200, $this->own()->getStatusCode());
    }

    public function testNothingIsExportedWithoutTheStoreOfTheWindow(): void
    {
        $container = self::getContainer();
        $container->set(AccountExportBudget::class, new AccountExportBudget(new BrokenStorage(), $container->get(LockFactory::class), $container->get(Clock::class)));

        foreach ([$this->own(), $this->staffExport($this->carla['customer'])] as $refused) {
            self::assertSame(503, $refused->getStatusCode());
            self::assertStringNotContainsString('Carla', $refused->getContent(false));
        }
    }

    /** After a step back a newer version has left a state that this one does not know: the data are still there. */
    public function testAnAccountInAnUnknownStateIsExportedAndDeletedLikeEveryOther(): void
    {
        $held = self::customerWith('newer@example.org', 'active', 'trash');
        self::db()->update('customer_account', ['status' => 'suspended'], ['id' => $held['account']]);
        self::assertSame('unknown', $this->staffExport($held['customer'])->toArray()['persons'][0]['account']['status']);

        $deleted = $this->client->request('DELETE', '/api/admin/customers/' . $held['customer'], ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => '{"version":1}']);
        self::assertSame(204, $deleted->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account WHERE id = ?', [$held['account']]));
    }

    public function testStaffExportAGuestTheTrashAndWithTheModulesOff(): void
    {
        $guest = self::customerWith('guest@example.org', null, 'trash')['customer'];
        $data = $this->staffExport($guest)->toArray();
        self::assertSame(['trash', '2031-03-01T10:00:00+00:00', null, [], []], [$data['customer']['status'], $data['customer']['trashedAt'], $data['persons'][0]['account'], $data['addresses'], $data['persons'][0]['comments']]);

        foreach (['invited', 'deactivated'] as $status) {
            $held = self::customerWith($status . '@example.org', $status);
            self::assertSame($status, $this->staffExport($held['customer'])->toArray()['persons'][0]['account']['status']);
        }
        // The right to one's data does not end with a module (plan 31, 6.3).
        self::customerAreaOn(false);
        self::assertSame(404, $this->own()->getStatusCode());
        self::assertSame(200, $this->staffExport($this->carla['customer'])->getStatusCode());
        self::getContainer()->get(ModuleStates::class)->save(ModuleRegistry::CUSTOMERS, false);
        self::assertSame(200, $this->staffExport($guest)->getStatusCode());
    }

    public function testTheSecurityLogNamesActorAndCustomerAndNothingElse(): void
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $handler->clear();
        $events = [];

        foreach ([$this->own(...), fn (): ResponseInterface => $this->staffExport($this->carla['customer'])] as $export) {
            self::assertSame(200, $export()->getStatusCode());

            foreach ($handler->getRecords() as $record) {
                if ('customer_exported' === ($record->context['event'] ?? null)) {
                    $events[] = $record->context;
                }
            }
            $handler->clear();
        }
        self::assertSame([
            ['event' => 'customer_exported', 'result' => 'success', 'actorId' => $this->carla['account'], 'customerId' => $this->carla['customer']],
            ['event' => 'customer_exported', 'result' => 'success', 'actorId' => $this->admin, 'customerId' => $this->carla['customer']],
        ], $events);
    }

    /** The deletion comes between the answer and its first byte: the file is whole. After it there is none, and the log says so. */
    public function testADeletionDuringTheDownloadCutsNothingAndTheNextOneFindsNobody(): void
    {
        $this->comment($this->carla['person'], 'The first comment.');
        $this->comment($this->carla['person'], 'The second comment.');
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $people = self::getContainer()->get(ManagePeople::class);
        $deleted = false;
        self::getContainer()->get('event_dispatcher')->addListener(KernelEvents::RESPONSE, function () use ($people, &$deleted): void {
            if (!$deleted) {
                $deleted = true;
                $people->trash($this->admin, $this->carla['customer'], $people->one($this->carla['customer'])->customer->revision);
                $people->delete($this->admin, $this->carla['customer'], $people->one($this->carla['customer'])->customer->revision);
            }
        });
        $results = static fn (): array => array_values(array_map(
            static fn (LogRecord $record): mixed => $record->context['result'],
            array_filter($handler->getRecords(), static fn (LogRecord $record): bool => 'customer_exported' === ($record->context['event'] ?? null)),
        ));

        $file = $this->staffExport($this->carla['customer'])->toArray();
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer WHERE id = ?', [$this->carla['customer']]));
        self::assertSame(['Carla', ['The first comment.', 'The second comment.'], 1], [$file['persons'][0]['firstName'], array_column($file['persons'][0]['comments'], 'text'), \count($file['persons'][0]['account']['devices'])]);
        self::assertSame(['success'], $results());

        $handler->clear();
        self::assertSame(404, $this->staffExport($this->carla['customer'])->getStatusCode());
        self::assertSame(['failure'], $results());
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    private function own(): ResponseInterface
    {
        return $this->client->request('GET', '/api/customer/export');
    }

    /** A colleague with a number and an address of his own, in a company that has a number for everybody. */
    private function bruno(): void
    {
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $company = $this->carla['customer'];
        $bruno = self::personBeside($company, 'b.b@example.org')['person'];
        self::db()->update('customer', ['company_name' => 'Beside Ltd'], ['id' => $company]);
        self::db()->update('customer_person', ['first_name' => 'Bruno', 'last_name' => 'Beside'], ['id' => $bruno]);
        $this->contact('mobile', '+49 170 5550102', $bruno, 'staff');
        $this->contact('email', 'private@example.net', $bruno, 'staff');
        $this->contact('email', 'bb@besideltd.example', $bruno, 'staff');
        $this->contact('phone', '02133 5550100', $bruno, 'staff');
        $this->contact('phone', '+49 2133 5550100', null, 'staff');
        $this->address($company, 'staff', ['firstName' => 'Bruno', 'lastName' => 'Beside', 'street' => 'His Street 2', 'phone' => '+49 2133 5550177']);
    }

    /**
     * @param 'free'|'items' $list
     *
     * @return list<array<string, mixed>>
     */
    private function mentions(string $list): array
    {
        return $this->client->request('GET', '/api/admin/customer-records/' . $this->carla['customer'] . '/persons/' . $this->carla['person'] . '/mentions')->toArray()[$list];
    }

    private function staffExport(string $customer): ResponseInterface
    {
        return $this->client->request('GET', '/api/admin/customers/' . $customer . '/export?version=' . $this->version($customer) . '&scope=' . $this->scope($customer, 'company'));
    }

    private function contactPersonExport(string $customer, string $person): ResponseInterface
    {
        return $this->client->request('GET', '/api/admin/customer-records/' . $customer . '/persons/' . $person . '/export?version=' . $this->version($customer) . '&scope=' . $this->scope($customer, 'contact_person'));
    }

    /** What the page shows; 1 for a customer who is gone. */
    private function version(string $customer): int
    {
        return max(1, (int) self::db()->fetchOne('SELECT revision FROM customer WHERE id = ?', [$customer]));
    }

    /** What the question before the export says of the customer it shows: a private customer has one file on both routes. */
    private function scope(string $customer, string $ofCompany): string
    {
        return 'company' === self::db()->fetchOne('SELECT kind FROM customer WHERE id = ?', [$customer]) ? $ofCompany : 'person';
    }

    /** @param array<string, string> $postal */
    private function address(string $customer, string $source, array $postal = []): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::db()->insert('customer_address', ['id' => $id, 'customer_id' => $customer, 'source' => $source, 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00', 'postal' => json_encode($postal + self::HOME, \JSON_THROW_ON_ERROR)]);

        return $id;
    }

    /** @param array<string, mixed> $body */
    private function share(array $body): ResponseInterface
    {
        return $this->client->request('POST', '/api/admin/customers/' . $this->carla['customer'] . '/share', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }

    /** @param ?string $person null for a contact detail of the customer */
    private function contact(string $kind, string $value, ?string $person = null, string $source = 'customer'): string
    {
        return (string) self::sample(self::db(), 'customer_contact', ['customer_id' => $this->carla['customer'], 'person_id' => $person, 'kind' => $kind, 'value' => $value, 'label' => null, 'source' => $source, 'shared_at' => null, 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00'])['id'];
    }

    private function mail(string $account, string $kind, ?string $record = null): void
    {
        self::sample(self::db(), 'mail_intent', ['occasion' => $kind, 'record_id' => $record ?? Uuid::v7()->toRfc4122(), 'address' => self::EMAIL, 'account_owner_id' => $account, 'status' => 'accepted', 'accepted_at' => '2031-03-01 10:00:00', 'snapshot_path' => null]);
    }

    private function comment(string $person, string $text): string
    {
        return (string) self::sample(self::db(), 'post_comment', ['author_kind' => 'customer', 'account_id' => $person, 'author_name' => 'Carla Customer', 'author_email' => null, 'message' => $text, 'locale' => 'en', 'status' => 'pending', 'parent_id' => null])['id'];
    }
}
