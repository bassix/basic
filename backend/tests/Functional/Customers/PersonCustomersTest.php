<?php

declare(strict_types=1);

namespace App\Tests\Functional\Customers;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Infrastructure\Persistence\Person\ErasePeople;
use App\Core\Customers\Infrastructure\Persistence\Person\RetainedPeople;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Mail\Infrastructure\Scheduler\ForgetBlockedAddresses;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\ParameterType;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Security\Http\Authenticator\Token\PostAuthenticationToken;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Staff manage customers of the person model while the customer area is available (#2506, slice 2): the invariants
 * INV-2 to INV-4 and INV-11 and the negative cases NEG-1, NEG-4 to NEG-8, NEG-11 and NEG-14 of the design check.
 */
#[Group('critical')]
final class PersonCustomersTest extends ApiTestCase
{
    use StaffAccounts;

    private const string CANARY_ADDRESS = 'canary-person-7f3a@example.org';

    private const string CANARY_NAME = 'Canarius-7f3a';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private string $admin;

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
        $this->admin = self::staff('operator@example.org');
        self::signInAs($this->client, $this->admin);
    }

    public function testDirectoryOrdersBothKindsOfAccountByLoginWithNeverLast(): void
    {
        $legacy = self::staff('legacy-login@example.org', profiles: [Profile::Customer]);
        $record = $this->customer('record-login@example.org');
        $never = $this->customer('never-login@example.org');
        self::db()->update('app_user', ['last_login_at' => '2030-01-01 10:00:00'], ['id' => $legacy]);
        self::db()->update('customer_account', ['last_login_at' => '2030-01-02 10:00:00'], ['id' => $this->account($record, 'active')]);
        $path = '/api/admin/customer-records?q=-login&sort=lastLogin&direction=';
        self::assertSame([$legacy, $record, $never], array_column($this->client->request('GET', $path . 'asc')->toArray()['items'], 'id'));
        self::assertSame([$record, $legacy, $never], array_column($this->client->request('GET', $path . 'desc')->toArray()['items'], 'id'));
    }

    public function testDirectoryKeepsBothOwnersWhenTheAreaIsAvailable(): void
    {
        $legacy = self::staff('legacy-both@example.org', profiles: [Profile::Customer]);
        $record = $this->send('POST', '', ['mainPerson' => ['email' => 'record-both@example.org']])->toArray();
        $states = self::getContainer()->get(ModuleStates::class);

        foreach ([false, true] as $active) {
            $states->save(ModuleRegistry::CUSTOMER_ACCOUNT, $active);
            $page = $this->client->request('GET', '/api/admin/customer-records?q=both&sort=email')->toArray();
            self::assertTrue($page['customerArea']);
            self::assertSame([$legacy, $record['id']], array_column($page['items'], 'id'));
            self::assertSame(['legacy', 'record'], array_column($page['items'], 'owner'));
            self::assertSame([$record['id']], array_column($this->client->request('GET', '/api/admin/customers?q=both')->toArray()['items'], 'id'));
            self::assertSame($legacy, $this->client->request('GET', '/api/admin/legacy-customers/' . $legacy)->toArray()['id']);
        }
    }

    public function testStaffCreateFindChangeTrashRestoreAndDeleteACustomerWithoutAccount(): void
    {
        $created = $this->send('POST', '', ['mainPerson' => ['email' => ' Ada@Example.org ', 'firstName' => ' Ada ', 'lastName' => 'Lovelace']]);
        self::assertSame(201, $created->getStatusCode());
        $customer = $created->toArray();
        self::assertSame(
            ['person', 'person', null, null, 'staff', null, 'Ada Lovelace', 'active', 1],
            [$customer['model'], $customer['kind'], $customer['companyName'], $customer['vatId'], $customer['source'], $customer['sharedAt'], $customer['name'], $customer['status'], $customer['version']],
        );
        $person = $customer['mainPerson'];
        self::assertSame(
            ['ada@example.org', 'Ada', 'Lovelace', null, 'staff', null, null],
            [$person['email'], $person['firstName'], $person['lastName'], $person['account'], $person['profileSource'], $person['sharedAt'], $person['verifiedAt']],
        );
        self::assertNotSame($customer['id'], $person['id'], 'The person has an id of its own (R-31-118).');
        self::assertSame($customer, $this->client->request('GET', '/api/admin/customers/' . $customer['id'])->toArray());

        $list = $this->client->request('GET', '/api/admin/customers?q=lovelace')->toArray();
        self::assertSame(['person', 1, [$customer['id']]], [$list['model'], $list['total'], array_column($list['items'], 'id')]);
        self::assertSame(['all' => 1, 'guest' => 1, 'account' => 0, 'trash' => 0], $list['counts']);
        // The name as the list shows it, and a search that names nobody.
        self::assertSame([$customer['id']], array_column($this->client->request('GET', '/api/admin/customers?q=' . rawurlencode('Ada Love'))->toArray()['items'], 'id'));
        self::assertSame(0, $this->client->request('GET', '/api/admin/customers?q=' . rawurlencode('Lovelace Ada'))->toArray()['total']);

        $changed = $this->send('PATCH', '/' . $customer['id'], ['version' => 1, 'mainPerson' => ['lastName' => 'Byron', 'locale' => 'pl']]);
        self::assertSame(200, $changed->getStatusCode());
        $after = $changed->toArray();
        self::assertSame(['Ada', 'Byron', 'pl', 'Ada Byron', 2], [$after['mainPerson']['firstName'], $after['mainPerson']['lastName'], $after['mainPerson']['locale'], $after['name'], $after['version']]);
        $same = $this->send('PATCH', '/' . $customer['id'], ['version' => 2, 'mainPerson' => ['lastName' => 'Byron']]);
        self::assertSame([200, 2], [$same->getStatusCode(), $same->toArray()['version']], 'A change without a difference keeps the version.');

        $trashed = $this->send('POST', '/' . $customer['id'] . '/trash', ['version' => 2]);
        self::assertSame([200, 'trash', 3], [$trashed->getStatusCode(), $trashed->toArray()['status'], $trashed->toArray()['version']]);
        self::assertNotNull($trashed->toArray()['trashedAt']);
        self::assertSame(404, $this->send('PATCH', '/' . $customer['id'], ['version' => 3, 'mainPerson' => ['lastName' => 'Gone']])->getStatusCode(), 'A customer in the trash is not changed.');
        self::assertSame('state_conflict', $this->send('POST', '/' . $customer['id'] . '/trash', ['version' => 3])->toArray(false)['code']);
        self::assertSame(['all' => 0, 'guest' => 0, 'account' => 0, 'trash' => 1], $this->client->request('GET', '/api/admin/customers')->toArray()['counts']);
        self::assertSame([$customer['id']], array_column($this->client->request('GET', '/api/admin/customers?status=trash')->toArray()['items'], 'id'));

        $restored = $this->send('POST', '/' . $customer['id'] . '/restore', ['version' => 3]);
        self::assertSame([200, 'active', null, 4], [$restored->getStatusCode(), $restored->toArray()['status'], $restored->toArray()['trashedAt'], $restored->toArray()['version']]);
        self::assertSame('state_conflict', $this->send('POST', '/' . $customer['id'] . '/restore', ['version' => 4])->toArray(false)['code']);
        $early = $this->send('DELETE', '/' . $customer['id'], ['version' => 4]);
        self::assertSame([409, 'state_conflict'], [$early->getStatusCode(), $early->toArray(false)['code']], 'Deletion follows the trash (decision D4).');

        self::assertSame(200, $this->send('POST', '/' . $customer['id'] . '/trash', ['version' => 4])->getStatusCode());
        self::assertSame(204, $this->send('DELETE', '/' . $customer['id'], ['version' => 5])->getStatusCode());
        self::assertSame(404, $this->client->request('GET', '/api/admin/customers/' . $customer['id'])->getStatusCode());
        self::assertSame([$person['id'], $customer['id']], $this->ledger->recorded, 'A line for the person and one for the customer (R-31-129).');
    }

    public function testTheErasureLedgerComesFirstAndAFailedAppendDeletesNothing(): void
    {
        $id = $this->customer('ledger@example.org');
        $person = $this->person($id);
        $account = $this->account($id, 'active');
        self::db()->insert('customer_address', ['id' => Uuid::v7()->toRfc4122(), 'customer_id' => $id, 'source' => 'staff', 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00', 'postal' => '{}']);
        self::assertSame(200, $this->send('POST', '/' . $id . '/trash', ['version' => 1])->getStatusCode());
        self::assertSame(2, (int) self::db()->fetchOne('SELECT security_version FROM customer_account WHERE id = ?', [$account]), 'The trash ends the sessions of the account, so a restore revives none (R-31-58).');
        $this->ledger->fail = true;
        $refused = $this->send('DELETE', '/' . $id, ['version' => 2]);
        self::assertSame([503, 'store_unavailable'], [$refused->getStatusCode(), $refused->toArray(false)['code']]);
        self::assertSame([1, 1, 1, 1], $this->rows($id));
        $bulk = $this->send('POST', '/bulk/delete', ['items' => [['id' => $id, 'version' => 2]]])->toArray();
        self::assertSame([['id' => $id, 'status' => 'failed', 'code' => 'store_unavailable']], $bulk['results']);
        self::assertSame([1, 1, 1, 1], $this->rows($id));

        $this->ledger->fail = false;
        self::assertSame(204, $this->send('DELETE', '/' . $id, ['version' => 2])->getStatusCode());
        self::assertSame([0, 0, 0, 0], $this->rows($id), 'Addresses, account, person and customer go without a database cascade.');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account WHERE id = ?', [$account]));
        self::assertSame([$person, $id], $this->ledger->recorded);
    }

    /** R-31-59: no id of an erased customer waits in the session table for a garbage collection that may never run. */
    public function testDeletingACustomerRemovesTheSessionRowsOfTheirSignInAndNoOthers(): void
    {
        $leaving = $this->customer('leaving@example.org');
        $staying = $this->customer('staying@example.org');
        $rows = ['session-of-leaving' => [$this->account($leaving, 'active'), $leaving], 'session-of-staying' => [$this->account($staying, 'active'), $staying]];

        foreach ($rows as $session => [$account, $customer]) {
            // The row as the session handler writes it: the token of the customer firewall, serialized inside the bag.
            $token = new PostAuthenticationToken(CustomerUser::of(new CustomerAccount($account, new PersonId($this->person($customer)), new CustomerId($customer), 1, true, null)), 'customer', []);
            $payload = '_sf2_attributes|' . serialize(['_security_customer' => serialize($token)]);
            self::db()->insert('customer_session', ['sess_id' => $session, 'sess_data' => $payload, 'sess_lifetime' => 43200, 'sess_time' => 1930212000], ['sess_data' => ParameterType::LARGE_OBJECT]);
        }
        self::assertSame(200, $this->send('POST', '/' . $leaving . '/trash', ['version' => 1])->getStatusCode());
        self::assertSame(2, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_session'), 'The trash ends the session by the security version; the row waits.');
        self::assertSame(204, $this->send('DELETE', '/' . $leaving, ['version' => 2])->getStatusCode());
        self::assertSame(['session-of-staying'], self::db()->fetchFirstColumn('SELECT sess_id FROM customer_session'));
    }

    public function testASecondCustomerWithTheSameNormalizedAddressIsRefusedAlsoAgainstTheTrash(): void
    {
        $first = $this->send('POST', '', ['mainPerson' => ['email' => 'a@example.org']])->toArray();
        $second = $this->send('POST', '', ['mainPerson' => ['email' => " A@Example.org \t"]]);
        self::assertSame(422, $second->getStatusCode(), 'A tab is a control character, not padding.');
        $second = $this->send('POST', '', ['mainPerson' => ['email' => ' A@Example.org ']]);
        self::assertSame(409, $second->getStatusCode());
        self::assertSame(
            ['customer_exists', [['field' => 'email', 'code' => 'customer']], $first['id']],
            [$second->toArray(false)['code'], $second->toArray(false)['violations'], $second->toArray(false)['customerId']],
        );
        self::assertSame(200, $this->send('POST', '/' . $first['id'] . '/trash', ['version' => 1])->getStatusCode());
        $third = $this->send('POST', '', ['mainPerson' => ['email' => 'a@example.org']]);
        self::assertSame([409, [['field' => 'email', 'code' => 'trash']]], [$third->getStatusCode(), $third->toArray(false)['violations']]);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer'));

        $other = $this->send('POST', '', ['mainPerson' => ['email' => 'b@example.org']])->toArray();
        $taken = $this->send('PATCH', '/' . $other['id'], ['version' => 1, 'mainPerson' => ['email' => 'A@example.org']]);
        self::assertSame([409, 'customer_exists', $first['id']], [$taken->getStatusCode(), $taken->toArray(false)['code'], $taken->toArray(false)['customerId']]);
        self::assertSame('b@example.org', self::db()->fetchOne('SELECT email FROM customer_person WHERE customer_id = ?', [$other['id']]));
    }

    public function testAStaffAccountAndACustomerShareAnAddressWithoutLinkOrTrace(): void
    {
        $created = $this->send('POST', '', ['mainPerson' => ['email' => 'Operator@example.org']]);
        self::assertSame(201, $created->getStatusCode());
        $body = $created->getContent();
        self::assertStringNotContainsString($this->admin, $body);
        self::assertSame(['model', 'id', 'kind', 'companyName', 'vatId', 'source', 'sharedAt', 'name', 'status', 'trashedAt', 'createdAt', 'updatedAt', 'version', 'mainPerson'], array_keys($created->toArray()));
        self::assertSame(['id', 'email', 'firstName', 'lastName', 'function', 'locale', 'profileSource', 'sharedAt', 'verifiedAt', 'account', 'lastLoginAt', 'invitedAt', 'invitationDelivery'], array_keys($created->toArray()['mainPerson']));
        self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM app_user WHERE email = 'operator@example.org'"));
        self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM customer_person WHERE email = 'operator@example.org'"));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account'));
    }

    public function testStaffChangeTheAddressOfAGuestButNeverOfACustomerWhoseAccountWasAccepted(): void
    {
        $guest = $this->customer('guest@example.org', ['verified_at' => '2031-03-01 10:00:00', 'shared_at' => '2031-03-01 10:00:00', 'profile_source' => 'customer']);
        $address = Uuid::v7()->toRfc4122();
        self::db()->insert('customer_address', ['id' => $address, 'customer_id' => $guest, 'source' => 'staff', 'shared_at' => '2031-03-01 10:00:00', 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00', 'postal' => '{}']);
        $moved = $this->send('PATCH', '/' . $guest, ['version' => 1, 'mainPerson' => ['email' => 'Moved@example.org']]);
        self::assertSame(200, $moved->getStatusCode());
        $after = $moved->toArray();
        self::assertSame(['moved@example.org', null, null, 'staff', 2], [$after['mainPerson']['email'], $after['mainPerson']['verifiedAt'], $after['mainPerson']['sharedAt'], $after['mainPerson']['profileSource'], $after['version']]);
        self::assertNull(self::db()->fetchOne('SELECT shared_at FROM customer_address WHERE id = ?', [$address]), 'A new address withdraws everything shared before (R-31-132).');

        // `closed` is no state this version knows. The row of the account decides, so the customer is no guest (R-31-05).
        foreach (['active' => 'active', 'deactivated' => 'deactivated', 'closed' => 'unknown'] as $state => $shown) {
            $holder = $this->customer($state . '@example.org');
            $this->account($holder, $state);
            $held = static fn (): array => [self::db()->fetchAssociative('SELECT * FROM customer WHERE id = ?', [$holder]), self::db()->fetchAssociative('SELECT * FROM customer_person WHERE customer_id = ?', [$holder])];
            $before = $held();

            foreach (['other-' . $state . '@example.org', $state . '@example.org'] as $value) {
                $refused = $this->send('PATCH', '/' . $holder, ['version' => 1, 'mainPerson' => ['email' => $value, 'firstName' => 'Never']]);
                self::assertSame([422, 'validation', [['field' => 'email', 'code' => 'has_account']]], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->toArray(false)['violations']], $state);
            }
            $stale = $this->send('PATCH', '/' . $holder, ['version' => 7, 'mainPerson' => ['email' => 'other-' . $state . '@example.org']]);
            self::assertSame([409, 'version_conflict', 1], [$stale->getStatusCode(), $stale->toArray(false)['code'], $stale->toArray(false)['currentVersion']], 'Whoever read an old state learns that first.');
            self::assertSame($before, $held());
            self::assertSame($shown, $this->client->request('GET', '/api/admin/customers/' . $holder)->toArray()['mainPerson']['account']);
            self::assertSame(200, $this->send('PATCH', '/' . $holder, ['version' => 1, 'mainPerson' => ['firstName' => 'Named']])->getStatusCode(), 'The other fields stay writable.');
        }
        // Whoever is only invited has never signed in: nobody else could correct the address (R-31-04).
        $invited = $this->customer('invited@example.org');
        $this->account($invited, 'invited');
        $corrected = $this->send('PATCH', '/' . $invited, ['version' => 1, 'mainPerson' => ['email' => 'other-invited@example.org']]);
        self::assertSame([200, 'other-invited@example.org', 'invited'], [$corrected->getStatusCode(), $corrected->toArray()['mainPerson']['email'], $corrected->toArray()['mainPerson']['account']]);
        $counts = $this->client->request('GET', '/api/admin/customers')->toArray()['counts'];
        self::assertSame(['all' => 5, 'guest' => 1, 'account' => 4, 'trash' => 0], $counts);
        self::assertSame([$guest], array_column($this->client->request('GET', '/api/admin/customers?status=guest')->toArray()['items'], 'id'));
        $states = array_column(array_column($this->client->request('GET', '/api/admin/customers?status=account')->toArray()['items'], 'mainPerson'), 'account');
        sort($states);
        self::assertSame(['active', 'deactivated', 'invited', 'unknown'], $states, 'An account in an unknown state is listed with the accounts.');
    }

    public function testAnAccountInAStateThisVersionDoesNotKnowGoesToTheTrashAndIsDeletedWithItsCustomer(): void
    {
        $id = $this->customer('closed@example.org');
        $account = $this->account($id, 'closed');
        self::assertSame(200, $this->send('POST', '/' . $id . '/trash', ['version' => 1])->getStatusCode());
        self::assertSame(2, (int) self::db()->fetchOne('SELECT security_version FROM customer_account WHERE id = ?', [$account]), 'The trash ends its sessions as for every account.');
        self::assertSame('unknown', $this->client->request('GET', '/api/admin/customers?status=trash')->toArray()['items'][0]['mainPerson']['account']);
        self::assertSame(204, $this->send('DELETE', '/' . $id, ['version' => 2])->getStatusCode());
        self::assertSame([0, 0, 0, 0], $this->rows($id));
    }

    public function testAStaffEditOfPersonFieldsMakesThemStaffEnteredAndUnshared(): void
    {
        $id = $this->customer('shared@example.org', ['profile_source' => 'customer', 'shared_at' => '2031-03-01 10:00:00', 'verified_at' => '2031-03-01 10:00:00']);
        $changed = $this->send('PATCH', '/' . $id, ['version' => 1, 'mainPerson' => ['firstName' => 'Typed by staff']])->toArray();
        self::assertSame(['staff', null], [$changed['mainPerson']['profileSource'], $changed['mainPerson']['sharedAt']]);
        self::assertNotNull($changed['mainPerson']['verifiedAt'], 'Only a new address is unproven.');
    }

    public function testRefusedBodiesStoreNothing(): void
    {
        $cases = [
            'server-managed status'   => [['mainPerson' => ['email' => 'x@example.org', 'status' => 'trash']], 'invalid_request', null],
            'server-managed revision' => [['mainPerson' => ['email' => 'x@example.org', 'revision' => 7]], 'invalid_request', null],
            'server-managed source'   => [['mainPerson' => ['email' => 'x@example.org', 'profileSource' => 'customer']], 'invalid_request', null],
            'verification'            => [['mainPerson' => ['email' => 'x@example.org', 'verifiedAt' => '2031-03-01T10:00:00+00:00']], 'invalid_request', null],
            'sharing'                 => [['mainPerson' => ['email' => 'x@example.org', 'sharedAt' => '2031-03-01T10:00:00+00:00']], 'invalid_request', null],
            'version on create'       => [['mainPerson' => ['email' => 'x@example.org', 'version' => 1]], 'invalid_request', null],
            'unknown member'          => [['mainPerson' => ['email' => 'x@example.org', 'displayName' => 'X']], 'invalid_request', null],
            'missing address'         => [['mainPerson' => ['firstName' => 'X']], 'validation', ['email', 'required']],
            'no address'              => [['mainPerson' => ['email' => 'not-an-address']], 'validation', ['email', 'invalid']],
            'header injection'        => [['mainPerson' => ['email' => "x@example.org\r\nBcc: y@example.org"]], 'validation', ['email', 'invalid']],
            'address type'            => [['mainPerson' => ['email' => ['x@example.org']]], 'validation', ['email', 'invalid']],
            'control character'       => [['mainPerson' => ['email' => 'x@example.org', 'firstName' => "A\u{0007}da"]], 'validation', ['firstName', 'control']],
            'format character'        => [['mainPerson' => ['email' => 'x@example.org', 'lastName' => "Love\u{202E}lace"]], 'validation', ['lastName', 'control']],
            '101 characters'          => [['mainPerson' => ['email' => 'x@example.org', 'lastName' => str_repeat('a', 101)]], 'validation', ['lastName', 'too_long']],
            'name type'               => [['mainPerson' => ['email' => 'x@example.org', 'firstName' => 7]], 'validation', ['firstName', 'invalid']],
            'language'                => [['mainPerson' => ['email' => 'x@example.org', 'locale' => 'xx']], 'validation', ['locale', 'invalid']],
            'telephone'               => [['mainPerson' => ['email' => 'x@example.org', 'phone' => '+49 30 1234']], 'invalid_request', null],
            'address of a customer'   => [['email' => 'x@example.org'], 'invalid_request', null],
            'status of a customer'    => [['status' => 'trash', 'mainPerson' => ['email' => 'x@example.org']], 'invalid_request', null],
            'revision of a customer'  => [['version' => 1, 'mainPerson' => ['email' => 'x@example.org']], 'invalid_request', null],
            'source of a customer'    => [['source' => 'customer', 'mainPerson' => ['email' => 'x@example.org']], 'invalid_request', null],
            'nobody'                  => [['kind' => 'person'], 'validation', ['email', 'required']],
            'a list for a person'     => [['mainPerson' => ['x@example.org']], 'validation', ['mainPerson', 'invalid']],
            'no company name'         => [['kind' => 'company', 'mainPerson' => ['email' => 'x@example.org']], 'validation', ['companyName', 'required']],
            'private with a company'  => [['kind' => 'person', 'companyName' => 'X Ltd', 'mainPerson' => ['email' => 'x@example.org']], 'validation', ['companyName', 'invalid']],
            'VAT id'                  => [['companyName' => 'X Ltd', 'vatId' => 'DE12'], 'validation', ['vatId', 'vat_format']],
            'company name length'     => [['companyName' => str_repeat('a', 101)], 'validation', ['companyName', 'too_long']],
            'kind'                    => [['kind' => 'club', 'companyName' => 'X'], 'validation', ['kind', 'invalid']],
        ];

        foreach ($cases as $name => [$body, $code, $violation]) {
            $response = $this->send('POST', '', $body);
            self::assertSame([422, $code], [$response->getStatusCode(), $response->toArray(false)['code']], $name);

            if (null !== $violation) {
                self::assertContains(['field' => $violation[0], 'code' => $violation[1]], $response->toArray(false)['violations'], $name);
            }
        }
        self::assertSame([0, 0], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM customer'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_person')]);
        self::assertSame(201, $this->send('POST', '', ['mainPerson' => ['email' => 'x@example.org', 'lastName' => str_repeat('a', 100)]])->getStatusCode(), 'The limit itself is allowed.');

        $id = $this->customer('change@example.org');

        foreach ([[['version' => 1], 'invalid_request'], [['mainPerson' => ['firstName' => 'No version']], 'validation'], [['version' => '1', 'mainPerson' => ['firstName' => 'Text version']], 'validation'], [['version' => 0, 'mainPerson' => ['firstName' => 'Zero']], 'validation'], [['version' => 1, 'mainPerson' => ['email' => null]], 'validation'], [['version' => 1, 'mainPerson' => null], 'validation'], [['version' => 1, 'mainPerson' => ['id' => 'x']], 'invalid_request'], [['version' => 1, 'mainPerson' => ['locale' => null]], 'validation'], [['version' => 1, 'status' => 'trash'], 'invalid_request']] as [$body, $code]) {
            $response = $this->send('PATCH', '/' . $id, $body);
            self::assertSame([422, $code], [$response->getStatusCode(), $response->toArray(false)['code']], json_encode($body, \JSON_THROW_ON_ERROR));
        }
        self::assertSame(422, $this->send('POST', '/' . $id . '/trash', ['version' => 1, 'notify' => true])->getStatusCode());
        self::assertSame(422, $this->send('POST', '/' . $id . '/trash', [])->getStatusCode());
        self::assertSame(400, $this->client->request('POST', '/api/admin/customers', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => '[]'])->getStatusCode());
        self::assertSame(413, $this->client->request('POST', '/api/admin/customers', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => '{"mainPerson":{"email":"' . str_repeat('a', 4096) . '"}}'])->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne("SELECT revision FROM customer WHERE id = ? AND status = 'active'", [$id]));

        foreach (['q=' . str_repeat('a', 201), 'status=pending', 'sort=state', 'direction=up', 'locale=xx', 'kind=club', 'size=7'] as $query) {
            self::assertSame(422, $this->client->request('GET', '/api/admin/customers?' . $query)->getStatusCode(), $query);
        }
    }

    public function testAStaleVersionChangesNothingAndOnlyItsOwnBulkRowFails(): void
    {
        $id = $this->customer('stale@example.org');
        self::assertSame(200, $this->send('PATCH', '/' . $id, ['version' => 1, 'mainPerson' => ['firstName' => 'Current']])->getStatusCode());
        $stale = $this->send('PATCH', '/' . $id, ['version' => 1, 'mainPerson' => ['firstName' => 'Stale']]);
        self::assertSame([409, 'version_conflict', 2], [$stale->getStatusCode(), $stale->toArray(false)['code'], $stale->toArray(false)['currentVersion']]);
        self::assertSame('version_conflict', $this->send('POST', '/' . $id . '/trash', ['version' => 1])->toArray(false)['code']);
        self::assertSame(200, $this->send('POST', '/' . $id . '/trash', ['version' => 2])->getStatusCode());
        self::assertSame('version_conflict', $this->send('POST', '/' . $id . '/restore', ['version' => 2])->toArray(false)['code']);
        self::assertSame('version_conflict', $this->send('DELETE', '/' . $id, ['version' => 2])->toArray(false)['code']);
        self::assertSame(['Current', 'trash', 3], $this->row('SELECT p.first_name, c.status, c.revision FROM customer c JOIN customer_person p ON p.customer_id = c.id WHERE c.id = ?', [$id]));

        $other = $this->customer('fresh@example.org');
        $unknown = Uuid::v7()->toRfc4122();
        $bulk = $this->send('POST', '/bulk/trash', ['items' => [['id' => $id, 'version' => 3], ['id' => strtoupper($other), 'version' => 1], ['id' => $unknown, 'version' => 1]]]);
        self::assertSame(200, $bulk->getStatusCode());
        self::assertSame([
            ['id' => $id, 'status' => 'failed', 'code' => 'state_conflict'],
            ['id' => $other, 'status' => 'ok'],
            ['id' => $unknown, 'status' => 'failed', 'code' => 'not_found'],
        ], $bulk->toArray()['results']);
        $restore = $this->send('POST', '/bulk/restore', ['items' => [['id' => $id, 'version' => 2], ['id' => $other, 'version' => 2]]])->toArray();
        self::assertSame([['id' => $id, 'status' => 'failed', 'code' => 'version_conflict'], ['id' => $other, 'status' => 'ok']], $restore['results']);

        foreach ([[], ['items' => []], ['items' => [['id' => $id]]], ['items' => [['id' => 'x', 'version' => 1]]], ['items' => [['id' => $id, 'version' => 3], ['id' => $id, 'version' => 3]]], ['items' => array_fill(0, 101, ['id' => $id, 'version' => 3])], ['items' => [['id' => $id, 'version' => 3]], 'notify' => true]] as $body) {
            self::assertSame(422, $this->send('POST', '/bulk/delete', $body)->getStatusCode(), json_encode(array_keys($body), \JSON_THROW_ON_ERROR));
        }
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer WHERE id = ?', [$id]));
    }

    public function testOnlyAnAdministratorWithAFreshPasswordReachesTheWrites(): void
    {
        $id = $this->customer('guarded@example.org');
        self::db()->executeStatement("UPDATE customer SET status = 'trash', revision = 2 WHERE id = ?", [$id]);
        $anonymous = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $anonymous->disableReboot();

        foreach ([['GET', ''], ['GET', '/' . $id], ['POST', ''], ['PATCH', '/' . $id], ['DELETE', '/' . $id], ['DELETE', '/' . $id . '/persons/' . $this->person($id)], ['POST', '/' . $id . '/trash'], ['POST', '/' . $id . '/restore'], ['POST', '/bulk/trash'], ['POST', '/bulk/restore'], ['POST', '/bulk/delete']] as [$method, $suffix]) {
            $options = 'GET' === $method ? [] : ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'], 'body' => '{"version":2,"mainPerson":{"email":"new@example.org"},"items":[]}'];
            $response = $anonymous->request($method, '/api/admin/customers' . $suffix, $options);
            self::assertSame(401, $response->getStatusCode(), $method . ' ' . $suffix);
            self::assertStringNotContainsString('guarded', $response->getContent(false));

            foreach ([Profile::Editorial, Profile::Contact, Profile::Customer] as $profile) {
                $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
                $client->disableReboot();
                $known = self::db()->fetchOne('SELECT id FROM app_user WHERE email = ?', [strtolower($profile->name) . '@example.org']);
                $account = \is_string($known) ? $known : self::staff(strtolower($profile->name) . '@example.org', profiles: [$profile]);
                self::signInAs($client, $account);
                $response = $client->request($method, '/api/admin/customers' . $suffix, $options);
                self::assertSame(403, $response->getStatusCode(), $profile->name . ' ' . $method . ' ' . $suffix);
                self::assertStringNotContainsString('guarded', $response->getContent(false));
            }
        }
        self::assertSame(['trash', 2], $this->row('SELECT status, revision FROM customer WHERE id = ?', [$id]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer'));

        // A remembered session is no fresh password: deletion asks for it again, and nothing is deleted.
        $remembered = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $remembered->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        $signedIn = $remembered->request('POST', '/api/login', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => self::credentials('operator@example.org', override: ['remember' => true])]);
        self::assertSame(200, $signedIn->getStatusCode());
        $remembered->getKernelBrowser()->getCookieJar()->expire('__Host-bx_session', '/', 'localhost');

        foreach ([['DELETE', '/' . $id], ['DELETE', '/' . $id . '/persons/' . $this->person($id)], ['POST', '/' . $id . '/restore'], ['POST', '/bulk/delete']] as [$method, $suffix]) {
            $response = $remembered->request($method, '/api/admin/customers' . $suffix, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => ['version' => 2]]);
            self::assertSame([403, 'password_confirmation_required'], [$response->getStatusCode(), $response->toArray(false)['code']], $method . ' ' . $suffix);
        }

        foreach (['customer-records', 'legacy-customers'] as $source) {
            $response = $remembered->request('POST', '/api/admin/' . $source . '/' . $id . '/number', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 2, 'customerNumber' => 'REF']]);
            self::assertSame([403, 'password_confirmation_required'], [$response->getStatusCode(), $response->toArray(false)['code']]);
        }
        self::assertSame(200, $remembered->request('GET', '/api/admin/customers/' . $id)->getStatusCode(), 'Reading needs no fresh password.');
        self::assertSame(['trash', 2], $this->row('SELECT status, revision FROM customer WHERE id = ?', [$id]));
    }

    public function testWithCustomersOffOnlyReadingTrashAndDeletionRemain(): void
    {
        $id = $this->customer('retained@example.org');
        $other = $this->customer('other@example.org');
        self::getContainer()->get(ModuleStates::class)->save(ModuleRegistry::CUSTOMERS, false);
        self::assertSame(200, $this->client->request('GET', '/api/admin/customers')->getStatusCode());
        self::assertSame(200, $this->client->request('GET', '/api/admin/customers/' . $id)->getStatusCode());
        self::assertSame(404, $this->send('POST', '', ['mainPerson' => ['email' => 'new@example.org']])->getStatusCode());
        self::assertSame(404, $this->send('PATCH', '/' . $id, ['version' => 1, 'mainPerson' => ['firstName' => 'Off']])->getStatusCode());
        self::assertSame(200, $this->send('POST', '/' . $id . '/trash', ['version' => 1])->getStatusCode());
        self::assertSame(404, $this->send('POST', '/' . $id . '/restore', ['version' => 2])->getStatusCode());
        self::assertSame(404, $this->send('POST', '/bulk/restore', ['items' => [['id' => $id, 'version' => 2]]])->getStatusCode());
        self::assertSame('ok', $this->send('POST', '/bulk/trash', ['items' => [['id' => $other, 'version' => 1]]])->toArray()['results'][0]['status']);
        self::assertSame(204, $this->send('DELETE', '/' . $id, ['version' => 2])->getStatusCode());
        self::assertSame('ok', $this->send('POST', '/bulk/delete', ['items' => [['id' => $other, 'version' => 2]]])->toArray()['results'][0]['status']);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer'));
    }

    public function testDeletingAGuestLeavesEverybodyElseWithTheSameAddress(): void
    {
        $address = 'operator@example.org';
        $id = $this->customer($address);
        self::db()->insert('newsletter_subscriber', ['id' => Uuid::v7()->toRfc4122(), 'email' => $address, 'locale' => 'en', 'text_version' => 'v1', 'status' => 'active', 'mails_sent' => 0, 'created_at' => '2031-03-01 10:00:00']);
        self::db()->insert('mail_intent', ['id' => Uuid::v7()->toRfc4122(), 'occasion' => 'contact-reply', 'record_id' => Uuid::v7()->toRfc4122(), 'role' => 'visitor', 'address' => $address, 'status' => 'queued', 'attempts' => 0, 'takeovers' => 0, 'created_at' => '2031-03-01 10:00:00']);
        self::assertSame(200, $this->send('POST', '/' . $id . '/trash', ['version' => 1])->getStatusCode());
        self::assertSame(204, $this->send('DELETE', '/' . $id, ['version' => 2])->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer'));
        self::assertSame('active', self::db()->fetchOne('SELECT status FROM app_user WHERE id = ?', [$this->admin]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber WHERE email = ?', [$address]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE address = ?', [$address]), 'A guest deletion never forgets mail by address.');
        self::assertSame(200, $this->client->request('GET', '/api/me')->getStatusCode());
    }

    public function testABlockOfAnAddressThatStaffChangeGoesOnWithoutNamingIt(): void
    {
        $id = $this->customer('blocked@example.org');
        $blocks = self::getContainer()->get(MailSuppressions::class);

        foreach (['blocked@example.org', 'other@example.org'] as $address) {
            $blocks->add(new MailSuppression(Uuid::v7()->toRfc4122(), $address, 'hard_bounce', '5.1.1', new \DateTimeImmutable('2031-03-01 10:00:00')));
        }
        self::assertSame(200, $this->send('PATCH', '/' . $id, ['version' => 1, 'mainPerson' => ['lastName' => 'Same address']])->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_suppression WHERE address = 'blocked@example.org'"));
        self::assertSame(409, $this->send('PATCH', '/' . $id, ['version' => 1, 'mainPerson' => ['email' => 'next@example.org']])->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_suppression WHERE address = 'blocked@example.org'"), 'A refused change leaves the block as it is.');

        self::assertSame(200, $this->send('PATCH', '/' . $id, ['version' => 2, 'mainPerson' => ['email' => 'next@example.org']])->getStatusCode());
        self::assertSame(['other@example.org'], self::db()->fetchFirstColumn("SELECT address FROM mail_suppression WHERE address LIKE '%@%'"));
        self::assertTrue($blocks->isSuppressed('blocked@example.org'));
        self::assertFalse($blocks->isSuppressed('next@example.org'));
    }

    /** @return iterable<string, array{bool, bool}> whether the module data go, and whether the customer has asked something on the website */
    public static function erasures(): iterable
    {
        foreach (['the deletion for good' => false, 'Delete module data' => true] as $way => $moduleData) {
            yield $way => [$moduleData, false];

            yield $way . ', and the confirmation of a contact request is in the outbox' => [$moduleData, true];
        }
    }

    /** #2848: a mail to a visitor is a reason to know the address, also once the customer is erased. The name goes with that mail. */
    #[DataProvider('erasures')]
    public function testABlockOfAnErasedCustomerGoesOnWithoutNamingAnybody(bool $moduleData, bool $asked): void
    {
        $id = $this->customer('blocked@example.org');
        $blocks = self::getContainer()->get(MailSuppressions::class);

        $request = Uuid::v7()->toRfc4122();

        foreach (['blocked@example.org' => $asked, 'other@example.org' => true] as $address => $mail) {
            $blocks->add(new MailSuppression(Uuid::v7()->toRfc4122(), $address, 'hard_bounce', '5.1.1', new \DateTimeImmutable('2031-03-01 10:00:00')));

            if ($mail) {
                self::getContainer()->get(MailIntents::class)->add(MailIntent::queue('contact-confirmation', 'other@example.org' === $address ? Uuid::v7()->toRfc4122() : $request, 'visitor', $address, [], new \DateTimeImmutable('2031-03-01 09:00:00')));
            }
        }

        if ($moduleData) {
            self::assertTrue(self::getContainer()->get(ErasePeople::class)->erase(ModuleRegistry::CUSTOMERS, RetainedPeople::TYPE, $id));
        } else {
            self::assertSame(200, $this->send('POST', '/' . $id . '/trash', ['version' => 1])->getStatusCode());
            self::assertSame(204, $this->send('DELETE', '/' . $id, ['version' => 2])->getStatusCode());
        }
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer WHERE id = ?', [$id]));
        $named = static fn (): array => self::db()->fetchFirstColumn("SELECT address FROM mail_suppression WHERE address LIKE '%@%' ORDER BY address");
        self::assertSame($asked ? ['blocked@example.org', 'other@example.org'] : ['other@example.org'], $named(), 'At once, without the daily task.');
        self::getContainer()->get(ForgetBlockedAddresses::class)();
        self::assertSame($asked ? ['blocked@example.org', 'other@example.org'] : ['other@example.org'], $named());

        if ($asked) {
            self::getContainer()->get(Transaction::class)->runWriting(static fn () => self::getContainer()->get(ForgetMailRecords::class)->forget('contact-confirmation', [$request]));
            self::assertSame(['other@example.org'], $named(), 'The name goes with the last mail.');
        }
        self::assertTrue($blocks->isSuppressed('blocked@example.org'));
    }

    public function testNoAddressOrNameReachesALogOrAnErrorBody(): void
    {
        $records = '';
        $events = [];
        // The handler forgets its records with every request, so each answer is followed by a collection.
        $collect = static function () use (&$records, &$events): void {
            $log = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $log);

            foreach ($log->getRecords() as $record) {
                $records .= $record->message . json_encode([$record->context, $record->extra], \JSON_PARTIAL_OUTPUT_ON_ERROR);
                $events[] = $record->context['event'] ?? null;
            }
            $log->clear();
        };
        $errors = '';
        $created = $this->send('POST', '', ['mainPerson' => ['email' => self::CANARY_ADDRESS, 'firstName' => self::CANARY_NAME, 'lastName' => self::CANARY_NAME]]);
        $collect();
        $id = $created->toArray()['id'];
        $requests = [
            ['POST', '', ['mainPerson' => ['email' => self::CANARY_ADDRESS, 'firstName' => self::CANARY_NAME]]],
            ['POST', '', ['mainPerson' => ['email' => self::CANARY_ADDRESS, 'firstName' => self::CANARY_NAME . "\u{0007}"]]],
            ['PATCH', '/' . $id, ['version' => 9, 'mainPerson' => ['lastName' => self::CANARY_NAME]]],
            ['PATCH', '/' . $id, ['version' => 1, 'mainPerson' => ['lastName' => self::CANARY_NAME . ' II']]],
            ['PATCH', '/' . $id, ['version' => 2, 'mainPerson' => ['email' => 'second-' . self::CANARY_ADDRESS]]],
            ['POST', '/' . $id . '/trash', ['version' => 3]],
            ['POST', '/' . $id . '/trash', ['version' => 4]],
            ['POST', '/bulk/restore', ['items' => [['id' => $id, 'version' => 4]]]],
            ['POST', '/' . $id . '/restore', ['version' => 5]],
            ['POST', '/bulk/trash', ['items' => [['id' => $id, 'version' => 5]]]],
            ['DELETE', '/' . $id, ['version' => 1]],
            ['POST', '/bulk/delete', ['items' => [['id' => $id, 'version' => 6]]]],
        ];

        foreach ($requests as [$method, $suffix, $body]) {
            $response = $this->send($method, $suffix, $body);
            $errors .= $response->getStatusCode() >= 400 ? $response->getContent(false) : '';
            $collect();
        }

        foreach (['/' . $id, '?status=' . self::CANARY_NAME, '?q=' . self::CANARY_NAME] as $suffix) {
            $response = $this->client->request('GET', '/api/admin/customers' . $suffix);
            $errors .= $response->getStatusCode() >= 400 ? $response->getContent(false) : '';
            $collect();
        }
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer'), 'The run reached the deletion.');
        self::assertNotSame('', $errors);

        foreach (['canary-person-7f3a', self::CANARY_NAME, base64_encode(self::CANARY_ADDRESS), strrev(self::CANARY_ADDRESS)] as $needle) {
            self::assertStringNotContainsStringIgnoringCase($needle, $records, 'log');
            self::assertStringNotContainsStringIgnoringCase($needle, $errors, 'error body');
        }

        foreach (['customer_created', 'customer_updated', 'customer_trashed', 'customer_restored', 'customer_deleted'] as $event) {
            self::assertContains($event, $events);
        }
        self::assertStringContainsString($id, $records, 'The security log names the customer by id.');
    }

    public function testTheModulesListNamesTheCustomerAreaWhereItIsAvailable(): void
    {
        $rows = array_column($this->client->request('GET', '/api/admin/modules')->toArray(), null, 'id');
        self::assertSame([true, ['customers', 'email']], [$rows['customer_account']['available'], $rows['customer_account']['requires']]);
        self::assertContains('customer_account', $rows['customers']['usedBy']);
        self::assertContains('customer_account', $rows['email']['usedBy']);
        self::assertCount(12, array_filter($rows, static fn (array $row): bool => 'starter' === $row['origin']));
    }

    public function testThePaletteFindsACustomerByTheWholeName(): void
    {
        $ada = $this->customer('countess@example.org', ['first_name' => 'Ada', 'last_name' => 'Lovelace']);
        $this->customer('adam@example.org', ['first_name' => 'Adam', 'last_name' => 'Lovell']);
        $this->customer('gone@example.org', ['first_name' => 'Ada', 'last_name' => 'Lovelace', 'status' => 'trash']);

        foreach (['Ada Lovelace', 'ada love', 'LOVELACE', 'countess@'] as $query) {
            $found = $this->client->request('GET', '/api/admin/search/customers?q=' . rawurlencode($query));
            self::assertSame(200, $found->getStatusCode(), $query);
            self::assertSame([['title' => 'Ada Lovelace', 'meta' => 'countess@example.org', 'kind' => 'customers', 'route' => '/customers/' . $ada]], $found->toArray()['items'], $query);
        }
    }

    public function testTheListPagesInAStableOrderWithinSearchAndLanguage(): void
    {
        $ids = [];

        for ($index = 0; $index < 26; ++$index) {
            $ids[] = $this->customer(sprintf('page-%02d@example.org', $index), ['last_name' => sprintf('Name %02d', 25 - $index), 'locale' => 0 === $index % 2 ? 'de' : 'fr']);
        }
        sort($ids);
        $this->customer('elsewhere@example.org');
        $first = $this->client->request('GET', '/api/admin/customers?q=page-&size=20')->toArray();
        $last = $this->client->request('GET', '/api/admin/customers?q=page-&size=20&page=2')->toArray();
        self::assertSame($ids, array_merge(array_column($first['items'], 'id'), array_column($last['items'], 'id')));
        self::assertSame([26, 2, 2, 20, 6], [$last['total'], $last['page'], $last['pages'], $last['size'], \count($last['items'])]);
        self::assertSame(['all' => 26, 'guest' => 26, 'account' => 0, 'trash' => 0], $last['counts']);
        self::assertSame(13, $this->client->request('GET', '/api/admin/customers?q=PAGE-&locale=fr')->toArray()['total']);
        $byName = $this->client->request('GET', '/api/admin/customers?q=page-&sort=name&direction=desc&size=20')->toArray();
        self::assertSame(['Name 25', 'Name 25'], [$byName['items'][0]['mainPerson']['lastName'], $byName['items'][0]['name']]);
        $byAddress = $this->client->request('GET', '/api/admin/customers?sort=email&size=100')->toArray();
        self::assertSame('elsewhere@example.org', $byAddress['items'][0]['mainPerson']['email']);
        self::assertSame([], $this->client->request('GET', '/api/admin/customers?q=100%25')->toArray()['items'], 'A wildcard in the search is a literal.');
        self::assertSame([], $this->client->request('GET', '/api/admin/customers?page=999999')->toArray()['items']);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** @param array<string, mixed> $body */
    private function send(string $method, string $suffix, array $body): ResponseInterface
    {
        return $this->client->request($method, '/api/admin/customers' . $suffix, [
            'headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'],
            'body'    => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR),
        ]);
    }

    /**
     * A private customer of staff with one person.
     *
     * @param array<string, mixed> $columns of the person, `status` of the customer
     */
    private function customer(string $email, array $columns = []): string
    {
        $id = Uuid::v7()->toRfc4122();
        $person = Uuid::v7()->toRfc4122();
        $dates = ['created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00'];
        self::db()->insert('customer', ['id' => $id, 'kind' => 'person', 'source' => 'staff', 'status' => $columns['status'] ?? 'active', 'revision' => 1] + $dates);
        unset($columns['status']);
        self::db()->insert('customer_person', $columns + ['id' => $person, 'customer_id' => $id, 'email' => $email, 'locale' => 'en', 'profile_source' => 'staff'] + $dates);
        self::db()->update('customer', ['main_person_id' => $person], ['id' => $id]);

        return $id;
    }

    private function person(string $customer): string
    {
        return (string) self::db()->fetchOne('SELECT main_person_id FROM customer WHERE id = ?', [$customer]);
    }

    private function account(string $customer, string $status): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::db()->insert('customer_account', [
            'id'               => $id, 'person_id' => $this->person($customer), 'status' => $status, 'password_hash' => 'invited' === $status ? null : 'hash',
            'security_version' => 1, 'version' => 1, 'created_at' => '2031-03-01 10:00:00',
        ]);

        return $id;
    }

    /** @return array{int, int, int, int} customer, address, person and account rows of one customer; an account counts by its person, also when that one is gone */
    private function rows(string $customer): array
    {
        return [
            (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer WHERE id = ?', [$customer]),
            (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_address WHERE customer_id = ?', [$customer]),
            (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_person WHERE customer_id = ?', [$customer]),
            (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account a LEFT JOIN customer_person p ON p.id = a.person_id WHERE p.customer_id = ? OR p.id IS NULL', [$customer]),
        ];
    }

    /**
     * @param list<mixed> $params
     *
     * @return list<mixed> the values of the one row, empty when there is none
     */
    private function row(string $sql, array $params): array
    {
        $row = self::db()->fetchAssociative($sql, $params);

        return false === $row ? [] : array_values($row);
    }

}
