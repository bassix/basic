<?php

declare(strict_types=1);

namespace App\Tests\Functional\Customers;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Customers\Application\Person\AddressInput;
use App\Core\Customers\Application\Person\CustomerAddresses;
use App\Core\Customers\Application\Person\CustomerContacts;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\OwnProfile;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonAddresses;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\UnknownAddress;
use App\Core\Customers\Application\Person\Viewer;
use App\Core\Customers\Domain\Person\PersonAddress;
use App\Core\Customers\Domain\Person\PersonBook;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\FiberLockStore;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TableSnapshot;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The address book of the person model (#2507; plan 31, R-31-61 to R-31-68, R-31-70 to R-31-75, R-31-104, R-31-105,
 * AK-31-18 to AK-31-20), for staff and for the signed-in customer, with the negative cases of the issue. Staff go
 * through their routes. The customer's side is called where its routes will call it, with the viewer `self`: the routes
 * and the sign-in come with the customer area.
 */
#[Group('critical')]
final class PersonAddressTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    private const string SITE = 'http://localhost';

    private const string EMAIL = 'carla@example.org';

    private const array HOME = ['firstName' => 'Carla', 'lastName' => 'Customer', 'company' => '', 'street' => 'Home Street 1', 'line2' => '', 'postalCode' => '41542', 'city' => 'Dormagen', 'region' => '', 'country' => 'DE', 'phone' => ''];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    /** @var array{customer: string, person: string} */
    private array $carla;

    private string $admin;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        $this->carla = self::customerWith(self::EMAIL);
        $this->admin = self::staff('operator@example.org');
        self::signInAs($this->client, $this->admin);
        self::assertSame(200, self::customerSignIn($this->client, self::EMAIL)->getStatusCode());
    }

    public function testBothSidesAddChangeAndRemoveAndTheFirstAddressBecomesBothDefaults(): void
    {
        self::assertSame(['items' => [], 'total' => 0, 'max' => 50, 'version' => $this->seen()], $this->own()->toArray());
        $home = $this->ownWrite('POST', '', ['version' => $this->seen(), ...self::HOME, 'lastName' => ' Customer ']);
        self::assertSame(201, $home->getStatusCode());
        self::assertSame([$this->seen(), 2], [$home->toArray()['version'], $this->revision()]);
        $work = $this->staffWrite('POST', '', ['version' => 2, ...self::HOME, 'street' => 'Work Road 2', 'country' => 'NL', 'postalCode' => '1011 ab'])->toArray();

        [$first, $second] = $this->staffBook()->toArray()['items'];
        self::assertSame(['id' => $home->toArray()['id']] + self::HOME + ['isDefaultBilling' => true, 'isDefaultShipping' => true, 'source' => 'customer'], array_slice($first, 0, 14));
        self::assertSame([$work['id'], 'staff', null, false, false], [$second['id'], $second['source'], $second['sharedAt'], $second['isDefaultBilling'], $second['isDefaultShipping']]);

        $changed = $this->ownWrite('PATCH', '/' . $first['id'], ['version' => $this->seen(), 'city' => 'Neuss', 'company' => null]);
        self::assertSame([200, $this->seen(), 4], [$changed->getStatusCode(), $changed->toArray()['version'], $this->revision()]);
        self::assertSame(['Neuss', 'Home Street 1'], [$this->own()->toArray()['items'][0]['city'], $this->own()->toArray()['items'][0]['street']]);
        $same = $this->ownWrite('PATCH', '/' . $first['id'], ['version' => $this->seen(), 'city' => 'Neuss']);
        self::assertSame([200, $this->seen(), 4], [$same->getStatusCode(), $same->toArray()['version'], $this->revision()], 'A change without a difference keeps the version.');
        self::assertSame('invalid_request', $this->ownWrite('PATCH', '/' . $first['id'], ['version' => $this->seen()])->toArray(false)['code']);

        foreach (['source' => 'customer', 'sharedAt' => null, 'isDefaultBilling' => true] as $member => $value) {
            self::assertSame(422, $this->ownWrite('PATCH', '/' . $first['id'], ['version' => $this->seen(), $member => $value])->getStatusCode(), $member . ' is the server\'s.');
        }
        self::assertSame(204, $this->staffWrite('DELETE', '/' . $first['id'], ['version' => 4])->getStatusCode());
        self::assertSame(204, $this->staffWrite('DELETE', '/' . $work['id'], ['version' => 5])->getStatusCode());
        self::assertSame([null, null, 0], [$this->pointer('billing'), $this->pointer('shipping'), $this->rows()]);
    }

    public function testAForeignAddressIsUnknownToEveryCall(): void
    {
        $other = $this->customer('other@example.org');
        $foreign = $this->address($other, 'customer');
        $mine = $this->address($this->carla['customer'], 'customer');

        foreach ([$foreign, Uuid::v7()->toRfc4122()] as $id) {
            foreach ([['PATCH', '/' . $id, ['version' => 1, 'city' => 'Taken']], ['DELETE', '/' . $id, ['version' => 9]], ['POST', '/' . $id . '/default', ['version' => 1, 'for' => ['billing']]]] as [$method, $suffix, $body]) {
                self::assertSame(404, $this->ownWrite($method, $suffix, $body)->getStatusCode(), 'own ' . $method);
                self::assertSame(404, $this->staffWrite($method, $suffix, $body)->getStatusCode(), 'staff ' . $method);
            }
            self::assertSame(404, $this->share(['revision' => 1, 'personIds' => [], 'company' => false, 'contactIds' => [], 'addressIds' => [$id]])->getStatusCode());

            foreach (Viewer::cases() as $viewer) {
                try {
                    $this->addresses()->copy(new CustomerId($this->carla['customer']), $id, $viewer);
                    self::fail('A foreign address was copied.');
                } catch (UnknownAddress) {
                    $this->addToAssertionCount(1);
                }
            }
        }
        self::assertSame(404, $this->client->request('GET', '/api/admin/customers/' . Uuid::v7()->toRfc4122() . '/addresses')->getStatusCode());
        self::assertSame([1, 1, 'Home Street 1'], [$this->revision(), $this->rows(), $this->own()->toArray()['items'][0]['street']]);
        self::assertSame($mine, $this->own()->toArray()['items'][0]['id']);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_address WHERE customer_id = ?', [$other]));
    }

    public function testAStaleRevisionWritesNothing(): void
    {
        $id = $this->address($this->carla['customer'], 'customer');
        $before = TableSnapshot::table(self::db(), 'customer_address');
        $writes = [['POST', '', ['version' => 2, ...self::HOME]], ['PATCH', '/' . $id, ['version' => 2, 'city' => 'Late']], ['DELETE', '/' . $id, ['version' => 2]], ['POST', '/' . $id . '/default', ['version' => 2, 'for' => ['billing']]]];

        foreach ($writes as [$method, $suffix, $body]) {
            foreach ([[$this->ownWrite($method, $suffix, $body), $this->seen()], [$this->staffWrite($method, $suffix, $body), 1]] as [$refused, $current]) {
                self::assertSame([409, 'version_conflict', $current], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->toArray(false)['currentVersion']], $method . $suffix);
            }
        }
        self::assertSame('version_conflict', $this->share(['revision' => 2, 'personIds' => [$this->carla['person']], 'company' => false, 'contactIds' => [], 'addressIds' => []])->toArray(false)['code']);

        foreach ([[], ['version' => '1'], ['version' => 0]] as $body) {
            self::assertSame(422, $this->staffWrite('DELETE', '/' . $id, $body)->getStatusCode());
        }
        self::assertSame($before, TableSnapshot::table(self::db(), 'customer_address'));
        self::assertNull($this->pointer('billing'));
    }

    public function testTheFiftyFirstAddressIsRefused(): void
    {
        foreach (range(1, 49) as $number) {
            $this->address($this->carla['customer'], 'customer');
        }
        self::assertSame(201, $this->ownWrite('POST', '', ['version' => $this->seen(), ...self::HOME])->getStatusCode(), 'The fiftieth fits.');

        foreach ([$this->ownWrite('POST', '', ['version' => $this->seen(), ...self::HOME]), $this->staffWrite('POST', '', ['version' => 2, ...self::HOME])] as $refused) {
            self::assertSame([422, [['field' => 'addresses', 'code' => 'too_many']]], [$refused->getStatusCode(), $refused->toArray(false)['violations']]);
        }
        self::assertSame([50, 2], [$this->rows(), $this->revision()]);
    }

    public function testTheLimitCountsForTheCustomerWhatTheySeeAndForStaffEverything(): void
    {
        foreach (range(1, 30) as $number) {
            $this->address($this->carla['customer'], 'staff');
        }

        foreach (range(1, 20) as $number) {
            $this->address($this->carla['customer'], 'customer');
        }
        $staff = $this->staffWrite('POST', '', ['version' => 1, ...self::HOME]);
        self::assertSame('too_many', $staff->toArray(false)['violations'][0]['code'], 'Staff count every row.');

        foreach (range(1, 30) as $added) {
            self::assertSame(201, $this->ownWrite('POST', '', ['version' => $this->seen(), ...self::HOME])->getStatusCode(), 'Hidden rows do not count for the customer: ' . $added);
        }
        $refused = $this->ownWrite('POST', '', ['version' => $this->seen(), ...self::HOME]);
        self::assertSame([422, [['field' => 'addresses', 'code' => 'too_many']]], [$refused->getStatusCode(), $refused->toArray(false)['violations']]);
        self::assertSame([80, 50], [$this->rows(), $this->own()->toArray()['total']]);
    }

    public function testHiddenRowsNeverRefuseTheCustomerAndAFullBookIsSharedAtOnce(): void
    {
        foreach (range(1, 100) as $number) {
            $this->address($this->carla['customer'], 'staff');
        }

        self::assertSame(422, $this->staffWrite('POST', '', ['version' => 1, ...self::HOME])->getStatusCode(), 'Staff count every row.');
        self::assertSame(200, $this->share(['revision' => 1, 'personIds' => [], 'company' => false, 'contactIds' => [], 'addressIds' => array_column($this->staffBook()->toArray()['items'], 'id')])->getStatusCode(), 'Every row of such a book can be shared at once.');
        self::db()->executeStatement('UPDATE customer_address SET shared_at = NULL');
        self::assertSame(201, $this->ownWrite('POST', '', ['version' => $this->seen(), ...self::HOME])->getStatusCode(), 'A refusal would tell that there are hidden addresses.');
    }

    public function testAnAddressOfTheCustomerBecomesTheDefaultTheyDoNotSee(): void
    {
        $hidden = $this->address($this->carla['customer'], 'staff');
        $seen = $this->address($this->carla['customer'], 'customer');
        self::db()->update('customer', ['default_billing_address_id' => $hidden, 'default_shipping_address_id' => $seen], ['id' => $this->carla['customer']]);

        $added = $this->ownWrite('POST', '', ['version' => $this->seen(), ...self::HOME])->toArray()['id'];
        self::assertSame([$added, $seen], [$this->pointer('billing'), $this->pointer('shipping')], 'Each role the customer sees no default in.');
        self::assertSame([false, true], array_column(array_slice($this->staffBook()->toArray()['items'], 0, 2), 'isDefaultShipping'), 'Staff see the change.');

        self::db()->update('customer', ['default_billing_address_id' => $hidden, 'default_shipping_address_id' => $hidden], ['id' => $this->carla['customer']]);
        $second = $this->ownWrite('POST', '', ['version' => $this->seen(), ...self::HOME])->toArray()['id'];
        self::assertSame([$second, $second], [$this->pointer('billing'), $this->pointer('shipping')]);
        $this->staffWrite('POST', '', ['version' => 3, ...self::HOME]);
        self::assertSame($second, $this->pointer('billing'), 'An address of staff moves no default of a book that has one.');
    }

    public function testADefaultTheCustomerRemovesMovesToTheOldestTheySee(): void
    {
        $hidden = $this->address($this->carla['customer'], 'staff', '2031-01-01 10:00:00');
        $chosen = $this->address($this->carla['customer'], 'customer', '2031-01-02 10:00:00');
        $seen = $this->address($this->carla['customer'], 'customer', '2031-01-03 10:00:00');
        self::db()->update('customer', ['default_billing_address_id' => $chosen, 'default_shipping_address_id' => $chosen], ['id' => $this->carla['customer']]);

        self::assertSame(204, $this->ownWrite('DELETE', '/' . $chosen, ['version' => $this->seen()])->getStatusCode());
        self::assertSame([$seen, $seen], [$this->pointer('billing'), $this->pointer('shipping')]);
        self::assertSame(204, $this->ownWrite('DELETE', '/' . $seen, ['version' => $this->seen()])->getStatusCode());
        self::assertSame([$hidden, $hidden], [$this->pointer('billing'), $this->pointer('shipping')], 'Without one they see, the oldest of all.');
    }

    public function testADefaultStaffRemoveMovesToTheOldestTheCustomerSees(): void
    {
        $hidden = $this->address($this->carla['customer'], 'staff', '2031-01-01 10:00:00');
        $chosen = $this->address($this->carla['customer'], 'customer', '2031-01-02 10:00:00');
        $seen = $this->address($this->carla['customer'], 'customer', '2031-01-03 10:00:00');
        self::db()->update('customer', ['default_billing_address_id' => $chosen, 'default_shipping_address_id' => $chosen], ['id' => $this->carla['customer']]);

        self::assertSame(204, $this->staffWrite('DELETE', '/' . $chosen, ['version' => 1])->getStatusCode());
        self::assertSame([$seen, $seen], [$this->pointer('billing'), $this->pointer('shipping')], 'The customer keeps a default they see.');
        self::assertSame(204, $this->staffWrite('DELETE', '/' . $seen, ['version' => 2])->getStatusCode());
        self::assertSame([$hidden, $hidden], [$this->pointer('billing'), $this->pointer('shipping')]);
    }

    public function testOnlyAChangedPostalCodeOrCountryIsChecked(): void
    {
        $id = $this->address($this->carla['customer'], 'customer');
        self::db()->update('customer_address', ['postal' => json_encode(['postalCode' => 'old 1'] + self::HOME, \JSON_THROW_ON_ERROR)], ['id' => $id]);

        self::assertSame(200, $this->ownWrite('PATCH', '/' . $id, ['version' => $this->seen(), 'city' => 'Neuss'])->getStatusCode());
        self::assertSame(422, $this->ownWrite('PATCH', '/' . $id, ['version' => $this->seen(), 'postalCode' => 'old 2'])->getStatusCode());
        self::assertSame(422, $this->ownWrite('PATCH', '/' . $id, ['version' => $this->seen(), 'country' => 'AT'])->getStatusCode());
        self::assertSame(200, $this->ownWrite('PATCH', '/' . $id, ['version' => $this->seen(), 'country' => 'AE', 'postalCode' => ''])->getStatusCode());
    }

    public function testAnObjectIsNeverTakenForAList(): void
    {
        $id = $this->address($this->carla['customer'], 'staff');
        $default = '/api/admin/customers/' . $this->carla['customer'] . '/addresses/' . $id . '/default';
        $share = '/api/admin/customers/' . $this->carla['customer'] . '/share';

        foreach ([
            [$default, '{"version":1,"for":{"0":"billing"}}'],
            [$share, '{"revision":1,"personIds":["' . $this->carla['person'] . '"],"company":false,"contactIds":[],"addressIds":{}}'],
            [$share, '{"revision":1,"personIds":[],"company":false,"contactIds":[],"addressIds":{"0":"' . $id . '"}}'],
            [$share, '{"revision":1,"personIds":{"0":"' . $this->carla['person'] . '"},"company":false,"contactIds":[],"addressIds":[]}'],
        ] as [$path, $body]) {
            $refused = $this->client->request('POST', $path, ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => $body]);
            self::assertSame(422, $refused->getStatusCode(), $body);
            self::assertSame('validation', $refused->toArray(false)['code']);
        }
        // A name that begins with U+0000 is no property name: broken JSON for staff as well.
        self::assertSame(400, $this->client->request('POST', $default, ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => '{"\u0000version":1}'])->getStatusCode());
        self::assertSame([1, null, null], [$this->revision(), $this->pointer('billing'), self::db()->fetchOne('SELECT shared_at FROM customer_address WHERE id = ?', [$id])]);
    }

    public function testOneShareNamesUpToAThousandIds(): void
    {
        $ids = [];

        foreach (range(1, 1001) as $number) {
            $ids[] = $this->address($this->carla['customer'], 'staff');
        }
        self::assertSame(1000, $this->staffBook()->toArray()['shareMax']);

        $over = $this->share(['revision' => 1, 'personIds' => [], 'company' => false, 'contactIds' => [], 'addressIds' => $ids]);
        self::assertSame([422, [['field' => 'addressIds', 'code' => 'invalid']]], [$over->getStatusCode(), $over->toArray(false)['violations']]);
        self::assertSame(200, $this->share(['revision' => 1, 'personIds' => [], 'company' => false, 'contactIds' => [], 'addressIds' => array_slice($ids, 0, 1000)])->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_address WHERE shared_at IS NULL'));
        self::assertSame(413, $this->staffWrite('POST', '', ['version' => 2, ...self::HOME, 'company' => str_repeat('a', 5000)])->getStatusCode(), 'Only the share takes a large body.');
    }

    public function testAnAddressStoredWithoutAPostcodeCanStillBeChangedElsewhere(): void
    {
        $id = $this->address($this->carla['customer'], 'customer');
        self::db()->update('customer_address', ['postal' => json_encode(['postalCode' => ''] + self::HOME, \JSON_THROW_ON_ERROR)], ['id' => $id]);

        self::assertSame(200, $this->staffWrite('PATCH', '/' . $id, ['version' => 1, 'city' => 'Neuss'])->getStatusCode());
        self::assertSame(422, $this->staffWrite('PATCH', '/' . $id, ['version' => 2, 'country' => 'AT'])->getStatusCode());
    }

    public function testADefaultChangeAndADeletionThatRaceCannotBothWin(): void
    {
        $first = $this->address($this->carla['customer'], 'customer');
        $second = $this->address($this->carla['customer'], 'customer');
        self::db()->update('customer', ['default_billing_address_id' => $first], ['id' => $this->carla['customer']]);
        $opened = $this->seen();
        $locks = new FiberLockStore();
        $addresses = $this->addressesWith(locks: $locks);
        $customer = $this->carla['customer'];
        $locks->pauseAt = 'customer-' . $customer;
        $delete = new \Fiber(fn () => $addresses->remove(new CustomerId($customer), $second, Viewer::Staff, $this->admin, ['version' => 1]));
        $choose = new \Fiber(fn (): array => $addresses->chooseDefault(new CustomerId($customer), $second, Viewer::Self, 'account', ['version' => $opened, 'for' => ['billing']]));
        self::assertSame('paused', $delete->start());
        self::assertSame('waiting', $choose->start(), 'The second write waits for the lock.');
        $delete->resume();

        try {
            $choose->resume();
            self::fail('Both writes won.');
        } catch (UnknownAddress) {
        }
        self::assertSame([$first, 1, 2], [$this->pointer('billing'), $this->rows(), $this->revision()]);
    }

    public function testTheFiftyFirstAddressCannotSlipInBesideAnother(): void
    {
        foreach (range(1, 49) as $number) {
            $this->address($this->carla['customer'], 'customer');
        }
        $opened = $this->seen();
        $locks = new FiberLockStore();
        $addresses = $this->addressesWith(locks: $locks);
        $customer = $this->carla['customer'];
        $locks->pauseAt = 'customer-' . $customer;
        $first = new \Fiber(fn (): array => $addresses->add(new CustomerId($customer), Viewer::Self, 'account', ['version' => $opened, ...self::HOME]));
        $second = new \Fiber(fn (): array => $addresses->add(new CustomerId($customer), Viewer::Staff, $this->admin, ['version' => 1, ...self::HOME]));
        self::assertSame('paused', $first->start());
        self::assertSame('waiting', $second->start());
        $first->resume();

        try {
            $second->resume();
            self::fail('A fifty-first address.');
        } catch (Rejected $refusal) {
            self::assertSame(Rejection::VersionConflict, $refusal->reason);
        }
        self::assertSame([50, 2], [$this->rows(), $this->revision()]);
    }

    public function testARevisionThatMovesBetweenReadAndWriteWritesNoRow(): void
    {
        $id = $this->address($this->carla['customer'], 'customer');
        $container = self::getContainer();
        // Another writer without the lock: the revision moves after it was compared and before it is written.
        $store = new readonly class($container->get(PersonAddresses::class), self::db()) implements PersonAddresses {
            public function __construct(private PersonAddresses $inner, private Connection $db)
            {
            }

            public function book(CustomerId $customer): PersonBook
            {
                $this->db->executeStatement('UPDATE customer SET revision = revision + 1 WHERE id = ?', [$customer->value]);

                return $this->inner->book($customer);
            }

            public function add(PersonAddress $address): void
            {
                $this->inner->add($address);
            }

            public function update(PersonAddress $address): void
            {
                $this->inner->update($address);
            }

            public function remove(CustomerId $customer, string $id): void
            {
                $this->inner->remove($customer, $id);
            }

            public function point(CustomerId $customer, ?string $billing, ?string $shipping): void
            {
                $this->inner->point($customer, $billing, $shipping);
            }
        };
        $addresses = $this->addressesWith($store);

        foreach ([
            fn (): array => $addresses->add(new CustomerId($this->carla['customer']), Viewer::Staff, $this->admin, ['version' => 1, ...self::HOME]),
            fn (): array => $addresses->chooseDefault(new CustomerId($this->carla['customer']), $id, Viewer::Staff, $this->admin, ['version' => 2, 'for' => ['billing']]),
        ] as $write) {
            try {
                $write();
                self::fail('A lost compare-and-set wrote.');
            } catch (Rejected $refusal) {
                self::assertSame(Rejection::VersionConflict, $refusal->reason);
            }
        }
        self::assertSame([1, null, 'Home Street 1'], [$this->rows(), $this->pointer('billing'), $this->staffBook()->toArray()['items'][0]['street']]);
    }

    public function testOnlyBillingAndShippingCanBeChosen(): void
    {
        $first = $this->address($this->carla['customer'], 'customer');
        $second = $this->address($this->carla['customer'], 'customer');

        foreach ([[], ['billing', 'billing'], ['home'], ['billing', 'home'], 'billing', ['for' => 'billing'], [1], null] as $for) {
            $body = ['version' => $this->seen()] + (null === $for ? [] : ['for' => $for]);
            self::assertSame(422, $this->ownWrite('POST', '/' . $second . '/default', $body)->getStatusCode(), json_encode($body, \JSON_THROW_ON_ERROR));
        }
        self::assertSame(422, $this->ownWrite('POST', '/' . $second . '/default', ['version' => $this->seen(), 'for' => ['billing'], 'extra' => 1])->getStatusCode());
        self::assertSame([1, null, null], [$this->revision(), $this->pointer('billing'), $this->pointer('shipping')]);

        self::assertSame(200, $this->ownWrite('POST', '/' . $second . '/default', ['version' => $this->seen(), 'for' => ['shipping']])->getStatusCode());
        self::assertSame([null, $second], [$this->pointer('billing'), $this->pointer('shipping')]);
        self::assertSame(200, $this->staffWrite('POST', '/' . $first . '/default', ['version' => 2, 'for' => ['shipping', 'billing']])->getStatusCode());
        self::assertSame([$first, $first, 3], [$this->pointer('billing'), $this->pointer('shipping'), $this->revision()]);
    }

    public function testARemovedDefaultMovesToTheOldestOtherAddress(): void
    {
        // Ids in the opposite order of the creation times, and two of one time: the time decides first, then the id.
        $newest = $this->address($this->carla['customer'], 'customer', '2031-03-03 10:00:00', '00000000-0000-7000-8000-000000000001');
        $second = $this->address($this->carla['customer'], 'customer', '2031-03-02 10:00:00', '00000000-0000-7000-8000-000000000003');
        $older = $this->address($this->carla['customer'], 'customer', '2031-03-02 10:00:00', '00000000-0000-7000-8000-000000000002');
        $chosen = $this->address($this->carla['customer'], 'customer', '2031-03-04 10:00:00');
        self::db()->update('customer', ['default_billing_address_id' => $chosen, 'default_shipping_address_id' => $newest], ['id' => $this->carla['customer']]);

        self::assertSame(204, $this->ownWrite('DELETE', '/' . $chosen, ['version' => $this->seen()])->getStatusCode());
        self::assertSame([$older, $newest], [$this->pointer('billing'), $this->pointer('shipping')], 'Only the role the removed one held moves.');
        self::assertSame(204, $this->staffWrite('DELETE', '/' . $older, ['version' => 2])->getStatusCode());
        self::assertSame($second, $this->pointer('billing'));
    }

    public function testADefaultChangeAndADeletionCannotBothWin(): void
    {
        $first = $this->address($this->carla['customer'], 'customer');
        $second = $this->address($this->carla['customer'], 'customer');

        // Both dialogs are opened now.
        $opened = $this->seen();
        self::assertSame(204, $this->staffWrite('DELETE', '/' . $second, ['version' => 1])->getStatusCode());
        self::assertSame(404, $this->ownWrite('POST', '/' . $second . '/default', ['version' => $opened, 'for' => ['billing']])->getStatusCode(), 'The address is gone.');
        $late = $this->ownWrite('POST', '/' . $first . '/default', ['version' => $opened, 'for' => ['billing']]);
        self::assertSame([409, 'version_conflict'], [$late->getStatusCode(), $late->toArray(false)['code']]);
        self::assertNull($this->pointer('billing'));
        self::assertSame(200, $this->ownWrite('POST', '/' . $first . '/default', ['version' => $this->seen(), 'for' => ['billing']])->getStatusCode());
        self::assertSame(409, $this->staffWrite('DELETE', '/' . $first, ['version' => 2])->getStatusCode());
        self::assertSame([$first, 1], [$this->pointer('billing'), $this->rows()]);
    }

    public function testWhatStaffEnteredStaysHiddenUntilSharedAndAfterEveryStaffEdit(): void
    {
        $customer = $this->carla['customer'];
        self::db()->executeStatement("UPDATE customer_person SET first_name = 'Stafftyped', profile_source = 'staff' WHERE customer_id = ?", [$customer]);
        $hidden = $this->staffWrite('POST', '', ['version' => 1, ...self::HOME, 'street' => 'canary-hidden-7f3a 9'])->toArray()['id'];
        self::assertSame($hidden, $this->pointer('billing'), 'The first address is the default (R-31-65), also a hidden one.');

        $this->assertNothingOfStaff($hidden);
        self::assertSame(404, $this->ownWrite('PATCH', '/' . $hidden, ['version' => $this->seen(), 'city' => 'Seen'])->getStatusCode());

        $mine = $this->ownWrite('POST', '', ['version' => $this->seen(), ...self::HOME])->toArray()['id'];
        $list = $this->own()->toArray();
        self::assertSame([1, [$mine], true, true], [$list['total'], array_column($list['items'], 'id'), $list['items'][0]['isDefaultBilling'], $list['items'][0]['isDefaultShipping']], 'The customer saw no default, so their address takes both.');
        self::assertArrayNotHasKey('source', $list['items'][0]);

        $shared = $this->share(['revision' => 3, 'personIds' => [$this->carla['person']], 'company' => false, 'contactIds' => [], 'addressIds' => [$hidden, $mine]]);
        self::assertSame([200, 4], [$shared->getStatusCode(), $shared->toArray()['version']]);
        self::assertNotNull($shared->toArray()['mainPerson']['sharedAt']);
        self::assertNull(self::db()->fetchOne('SELECT shared_at FROM customer_address WHERE id = ?', [$mine]), 'What the customer entered needs no sharing.');
        $list = $this->own()->toArray();
        self::assertSame([[$hidden, $mine], false, true], [array_column($list['items'], 'id'), $list['items'][0]['isDefaultBilling'], $list['items'][1]['isDefaultBilling']]);
        self::assertTrue($this->person()->visibleToHolder(), 'The name is shared.');
        self::assertSame('canary-hidden-7f3a 9', $this->addresses()->copy(new CustomerId($customer), $hidden, Viewer::Self)->street);
        $again = $this->share(['revision' => 4, 'personIds' => [$this->carla['person']], 'company' => false, 'contactIds' => [], 'addressIds' => [$hidden]]);
        self::assertSame([200, 4], [$again->getStatusCode(), $again->toArray()['version']], 'Nothing hidden was chosen, so nothing changed.');

        // A staff edit hides the edited address again, whether staff or the customer had entered it (R-31-104).
        self::assertSame(200, $this->staffWrite('PATCH', '/' . $hidden, ['version' => 4, 'city' => 'Köln'])->getStatusCode());
        self::assertSame([$mine], array_column($this->own()->toArray()['items'], 'id'));
        self::assertSame(200, $this->staffWrite('PATCH', '/' . $mine, ['version' => 5, 'city' => 'Bonn'])->getStatusCode());
        self::assertSame(0, $this->own()->toArray()['total']);
        self::assertSame('staff', self::db()->fetchOne('SELECT source FROM customer_address WHERE id = ?', [$mine]));

        $stale = $this->share(['revision' => 5, 'personIds' => [], 'company' => false, 'contactIds' => [], 'addressIds' => [$hidden, $mine]]);
        self::assertSame([409, 'version_conflict'], [$stale->getStatusCode(), $stale->toArray(false)['code']]);
        self::assertSame(0, $this->own()->toArray()['total']);
        self::assertSame(200, $this->share(['revision' => 6, 'personIds' => [], 'company' => false, 'contactIds' => [], 'addressIds' => [$hidden, $mine]])->getStatusCode());
        self::assertSame(2, $this->own()->toArray()['total']);

        // The customer's own edit makes the address theirs, which a later staff view names.
        self::assertSame(200, $this->ownWrite('PATCH', '/' . $mine, ['version' => $this->seen(), 'city' => 'Ulm'])->getStatusCode());
        self::assertSame('customer', self::db()->fetchOne('SELECT source FROM customer_address WHERE id = ?', [$mine]));
    }

    /** What staff share of the customer is for all its persons; a name is for the person alone (R-31-131, R-31-73). */
    public function testStaffShareTheCompanyAndTheNamesOfItsPersonsEachForItself(): void
    {
        $customer = $this->carla['customer'];
        $bruno = self::personBeside($customer, 'bruno@example.org', first: true)['person'];
        self::db()->executeStatement("UPDATE customer SET source = 'staff', vat_id = 'DE123456789' WHERE id = ?", [$customer]);
        self::db()->executeStatement("UPDATE customer_person SET profile_source = 'staff' WHERE customer_id = ?", [$customer]);
        $of = static fn (string $person): array => array_intersect_key((array) self::getContainer()->get(OwnProfile::class)->of(new PersonId($person)), ['firstName' => true, 'kind' => true, 'companyName' => true, 'vatId' => true]);
        $private = ['kind' => 'person', 'companyName' => null, 'vatId' => null];
        $company = ['kind' => 'company', 'companyName' => 'Beside Ltd', 'vatId' => 'DE123456789'];
        self::assertEquals([['firstName' => null] + $private, ['firstName' => null] + $private], [$of($this->carla['person']), $of($bruno)]);

        $shared = $this->share(['revision' => 1, 'personIds' => [$bruno], 'company' => false, 'contactIds' => [], 'addressIds' => []]);
        self::assertSame([200, 2], [$shared->getStatusCode(), $shared->toArray()['version']]);
        self::assertEquals([['firstName' => null] + $private, ['firstName' => 'Bruno'] + $private], [$of($this->carla['person']), $of($bruno)]);

        $shared = $this->share(['revision' => 2, 'personIds' => [], 'company' => true, 'contactIds' => [], 'addressIds' => []]);
        self::assertSame([200, 3], [$shared->getStatusCode(), $shared->toArray()['version']]);
        self::assertNotNull($shared->toArray()['sharedAt']);
        self::assertEquals([['firstName' => null] + $company, ['firstName' => 'Bruno'] + $company], [$of($this->carla['person']), $of($bruno)]);
        self::assertSame(3, $this->share(['revision' => 3, 'personIds' => [$bruno], 'company' => true, 'contactIds' => [], 'addressIds' => []])->toArray()['version'], 'Nothing hidden was chosen, so nothing changed.');

        $foreign = self::customerWith('foreign@example.org', null)['person'];
        self::assertSame(404, $this->share(['revision' => 3, 'personIds' => [$foreign, $this->carla['person']], 'company' => false, 'contactIds' => [], 'addressIds' => []])->getStatusCode());
        self::assertSame([['firstName' => null], 3], [array_intersect_key($of($this->carla['person']), ['firstName' => true]), $this->revision()], 'With a person of another customer nothing is shared.');

        // A new address withdraws the name of that person. The company stays for the colleague, who has an active account (R-31-132).
        self::assertSame(200, $this->write('PATCH', '/api/admin/customers/' . $customer, ['version' => 3, 'mainPerson' => ['email' => 'moved@example.org']])->getStatusCode());
        self::assertEquals([['firstName' => null] + $company, ['firstName' => null] + $company], [$of($this->carla['person']), $of($bruno)]);
        // Nobody who can sign in would lose sight of it now, so the company goes with the name.
        self::db()->executeStatement("UPDATE customer_account SET status = 'deactivated'");
        self::assertSame(200, $this->write('PATCH', '/api/admin/customers/' . $customer, ['version' => 4, 'mainPerson' => ['email' => 'moved.again@example.org']])->getStatusCode());
        self::assertEquals([['firstName' => null] + $private, ['firstName' => null] + $private], [$of($this->carla['person']), $of($bruno)]);
    }

    public function testAShareThatNamesADeletedAddressIsStaleNotUnknown(): void
    {
        $id = $this->address($this->carla['customer'], 'staff');
        self::assertSame(204, $this->staffWrite('DELETE', '/' . $id, ['version' => 1])->getStatusCode());

        $stale = $this->share(['revision' => 1, 'personIds' => [], 'company' => false, 'contactIds' => [], 'addressIds' => [$id]]);
        self::assertSame([409, 'version_conflict'], [$stale->getStatusCode(), $stale->toArray(false)['code']]);
        self::assertSame(404, $this->share(['revision' => 2, 'personIds' => [], 'company' => false, 'contactIds' => [], 'addressIds' => [$id]])->getStatusCode());
    }

    public function testACopyDoesNotFollowLaterChanges(): void
    {
        $id = $this->address($this->carla['customer'], 'customer');
        $copy = $this->addresses()->copy(new CustomerId($this->carla['customer']), $id, Viewer::Staff);

        self::assertSame(200, $this->staffWrite('PATCH', '/' . $id, ['version' => 1, 'street' => 'Changed 5'])->getStatusCode());
        self::assertSame(204, $this->staffWrite('DELETE', '/' . $id, ['version' => 2])->getStatusCode());
        self::assertSame(self::HOME, $copy->values());
    }

    public function testTheShareBodyIsExactlyRevisionPersonsCompanyAddressAndContactIds(): void
    {
        $id = $this->address($this->carla['customer'], 'staff');
        $valid = ['revision' => 1, 'personIds' => [], 'company' => false, 'contactIds' => [], 'addressIds' => [$id]];
        $bodies = [
            ['addressIds' => []] + $valid,
            ['addressIds' => [$id, $id]] + $valid,
            ['addressIds' => [$id, strtoupper($id)]] + $valid,
            ['addressIds' => ['x']] + $valid,
            ['addressIds' => 'all'] + $valid,
            ['company' => 1] + $valid,
            ['personIds' => null] + $valid,
            ['personIds' => ['x']] + $valid,
            ['personIds' => [$this->carla['person'], $this->carla['person']]] + $valid,
            ['person' => true] + $valid,
            ['revision' => '1'] + $valid,
            $valid + ['sharedAt' => '2031-03-01T10:00:00+00:00'],
            ['revision' => 1, 'personIds' => [$this->carla['person']]],
            ['revision' => 1, 'personIds' => [$this->carla['person']], 'addressIds' => []],
        ];

        foreach ($bodies as $body) {
            self::assertSame(422, $this->share($body)->getStatusCode(), json_encode($body, \JSON_THROW_ON_ERROR));
        }
        self::assertNull(self::db()->fetchOne('SELECT shared_at FROM customer_address WHERE id = ?', [$id]));
        self::assertSame(1, $this->revision());
    }

    public function testTheSecurityLogNamesTheAddressAndRefusedWritesButNoValue(): void
    {
        $lines = [];
        // The handler forgets its records with every request, so each answer is followed by a collection.
        $collect = static function () use (&$lines): void {
            $log = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $log);

            foreach ($log->getRecords() as $record) {
                $lines[] = $record->context;
            }
            $log->clear();
        };
        $id = $this->staffWrite('POST', '', ['version' => 1, ...self::HOME, 'street' => 'canary-street-9d1 1'])->toArray()['id'];
        $collect();
        $own = $this->ownWrite('POST', '', ['version' => $this->seen(), ...self::HOME])->toArray()['id'];
        $collect();
        $this->ownWrite('PATCH', '/' . $own, ['version' => 1, 'city' => 'canary-city-9d1']);
        $collect();
        $this->share(['revision' => 1, 'personIds' => [], 'company' => false, 'contactIds' => [], 'addressIds' => [$id]]);
        $collect();

        $found = static fn (string $event, string $result): array => array_values(array_filter($lines, static fn (array $line): bool => ($line['event'] ?? null) === $event && $line['result'] === $result));
        self::assertSame($id, $found('customer_address_added', 'success')[0]['addressId']);
        self::assertSame([$own, ['billing', 'shipping']], [$found('customer_address_added', 'success')[1]['addressId'], $found('customer_address_added', 'success')[1]['defaultFor']], 'The log names the default that moved.');
        self::assertSame(['version_conflict', $own, $this->carla['customer']], [$found('customer_address_changed', 'failure')[0]['reason'], $found('customer_address_changed', 'failure')[0]['addressId'], $found('customer_address_changed', 'failure')[0]['customerId']]);
        self::assertSame('version_conflict', $found('customer_data_shared', 'failure')[0]['reason']);
        self::assertStringNotContainsString('canary-', json_encode($lines, \JSON_THROW_ON_ERROR));
    }

    public function testTheBookNeedsItsModuleAndASignedInStaffMember(): void
    {
        $customer = $this->carla['customer'];
        $id = $this->address($customer, 'customer');
        $states = self::getContainer()->get(ModuleStates::class);

        self::customerAreaOn(false);
        self::assertSame(200, $this->staffBook()->getStatusCode(), 'Staff keep the book while the customer area is off.');
        $states->save(ModuleRegistry::CUSTOMERS, false);
        self::assertSame(404, $this->staffBook()->getStatusCode());
        self::assertSame(404, $this->staffWrite('DELETE', '/' . $id, ['version' => 1])->getStatusCode());
        self::assertSame(404, $this->share(['revision' => 1, 'personIds' => [$this->carla['person']], 'company' => false, 'contactIds' => [], 'addressIds' => []])->getStatusCode());
        $states->save(ModuleRegistry::CUSTOMERS, true);
        self::customerAreaOn();

        // A customer in the trash is read by staff and written by nobody.
        self::db()->executeStatement("UPDATE customer SET status = 'trash' WHERE id = ?", [$customer]);
        self::assertSame(200, $this->staffBook()->getStatusCode());

        foreach ([['POST', '', ['version' => 1, ...self::HOME]], ['PATCH', '/' . $id, ['version' => 1, 'city' => 'No']], ['DELETE', '/' . $id, ['version' => 1]], ['POST', '/' . $id . '/default', ['version' => 1, 'for' => ['billing']]]] as [$method, $suffix, $body]) {
            self::assertSame(404, $this->staffWrite($method, $suffix, $body)->getStatusCode(), $method . $suffix);
        }
        self::assertSame(404, $this->share(['revision' => 1, 'personIds' => [$this->carla['person']], 'company' => false, 'contactIds' => [], 'addressIds' => []])->getStatusCode());
        self::db()->executeStatement("UPDATE customer SET status = 'active' WHERE id = ?", [$customer]);

        $path = '/api/admin/customers/' . $customer . '/addresses';
        $foreign = $this->client->request('POST', $path, ['headers' => ['Origin' => 'https://evil.example', 'Content-Type' => 'application/json'], 'body' => json_encode(['version' => 1, ...self::HOME], \JSON_THROW_ON_ERROR)]);
        self::assertSame(403, $foreign->getStatusCode());
        self::assertSame(413, $this->staffWrite('POST', '', ['version' => 1, ...self::HOME, 'line2' => str_repeat('x', 5000)])->getStatusCode());
        self::assertStringContainsString('no-store', (string) $this->staffBook()->getHeaders()['cache-control'][0]);
        $this->client->getKernelBrowser()->getCookieJar()->clear();
        self::assertSame(401, $this->staffBook()->getStatusCode());
        self::assertSame(401, $this->share(['revision' => 1, 'personIds' => [$this->carla['person']], 'company' => false, 'contactIds' => [], 'addressIds' => []])->getStatusCode());
        self::assertSame([1, 1], [$this->rows(), $this->revision()]);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    private function assertNothingOfStaff(string $hidden): void
    {
        $list = $this->own();
        self::assertSame(['items' => [], 'total' => 0, 'max' => 50], array_diff_key($list->toArray(), ['version' => true]));
        self::assertStringNotContainsString($hidden, $list->getContent());
        self::assertFalse($this->person()->visibleToHolder());

        try {
            $this->addresses()->copy(new CustomerId($this->carla['customer']), $hidden, Viewer::Self);
            self::fail('A hidden address was copied for the customer.');
        } catch (UnknownAddress) {
            $this->addToAssertionCount(1);
        }
    }

    /** The service with the given store of the addresses and locks that two fibers can queue on. */
    private function addressesWith(?PersonAddresses $store = null, ?FiberLockStore $locks = null): CustomerAddresses
    {
        $container = self::getContainer();

        return new CustomerAddresses($container->get(People::class), $store ?? $container->get(PersonAddresses::class), $container->get(CustomerContacts::class), $container->get(AddressInput::class), $container->get(Transaction::class), new LockFactory($locks ?? new InMemoryStore()), $container->get(Clock::class), new NullLogger());
    }

    private function addresses(): CustomerAddresses
    {
        return self::getContainer()->get(CustomerAddresses::class);
    }

    private function person(): \App\Core\Customers\Domain\Person\Person
    {
        return self::getContainer()->get(People::class)->find(new CustomerId($this->carla['customer']))->person ?? throw new \LogicException('No customer.');
    }

    private function address(string $customer, string $source, string $at = '2031-03-01 10:00:00', ?string $id = null): string
    {
        $id ??= Uuid::v7()->toRfc4122();
        self::db()->insert('customer_address', ['id' => $id, 'customer_id' => $customer, 'source' => $source, 'created_at' => $at, 'updated_at' => $at, 'postal' => json_encode(self::HOME, \JSON_THROW_ON_ERROR)]);

        return $id;
    }

    private function revision(): int
    {
        return (int) self::db()->fetchOne('SELECT revision FROM customer WHERE id = ?', [$this->carla['customer']]);
    }

    private function rows(): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_address WHERE customer_id = ?', [$this->carla['customer']], [ParameterType::STRING]);
    }

    private function pointer(string $role): ?string
    {
        return self::db()->fetchOne('SELECT default_' . $role . '_address_id FROM customer WHERE id = ?', [$this->carla['customer']]);
    }

    private function own(): ResponseInterface
    {
        return $this->client->request('GET', '/api/customer/addresses');
    }

    private function staffBook(): ResponseInterface
    {
        return $this->client->request('GET', '/api/admin/customers/' . $this->carla['customer'] . '/addresses');
    }

    /** @param array<string, mixed> $body */
    private function ownWrite(string $method, string $suffix, array $body): ResponseInterface
    {
        // A test sends more writes than one account may in ten minutes.
        self::db()->executeStatement('DELETE FROM rate_limit_states');

        return $this->write($method, '/api/customer/addresses' . $suffix, $body);
    }

    /** The version the customer's side hands out now: a value over what the customer sees, not the revision. */
    private function seen(): int
    {
        return $this->addresses()->list(new CustomerId($this->carla['customer']), Viewer::Self)['version'];
    }

    /** @param array<string, mixed> $body */
    private function staffWrite(string $method, string $suffix, array $body): ResponseInterface
    {
        return $this->write($method, '/api/admin/customers/' . $this->carla['customer'] . '/addresses' . $suffix, $body);
    }

    /** @param array<string, mixed> $body */
    private function share(array $body): ResponseInterface
    {
        return $this->write('POST', '/api/admin/customers/' . $this->carla['customer'] . '/share', $body);
    }

    private function customer(string $email): string
    {
        return self::customerWith($email, null)['customer'];
    }

    /** @param array<string, mixed> $body */
    private function write(string $method, string $path, array $body): ResponseInterface
    {
        return $this->client->request($method, $path, [
            'headers' => ['Origin' => self::SITE, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'],
            'body'    => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR),
        ]);
    }
}
