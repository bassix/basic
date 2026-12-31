<?php

declare(strict_types=1);

namespace App\Tests\Functional\Customers;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\Profile;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
final class CombinedCustomerDirectoryTest extends ApiTestCase
{
    use StaffAccounts;

    private const string PATH = '/api/admin/customer-records';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testOneWindowIncludesMixedAccountsAndKeepsTheirCredentials(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $staff = self::staff('operator@example.org');
        $mixed = self::staff('a-canary@example.org', profiles: [Profile::Contact, Profile::Customer]);
        $trash = self::staff('trash-canary@example.org', 'trash', [Profile::Customer]);

        for ($i = 1; $i <= 19; ++$i) {
            self::staff('b-canary' . $i . '@example.org', 1 === $i ? 'pending' : 'deactivated', [Profile::Customer]);
        }
        self::assertSame(401, $client->request('GET', self::PATH)->getStatusCode());
        self::signInAs($client, self::staff('reader@example.org', profiles: [Profile::Contact]));
        self::assertSame(403, $client->request('GET', self::PATH)->getStatusCode());
        self::signInAs($client, $staff);
        $snapshot = static fn (): array => self::db()->fetchAllAssociative('SELECT id, security_version, password_hash FROM app_user ORDER BY id');
        $before = $snapshot();
        $body = ['mainPerson' => ['email' => 'z-canary@example.org']];
        $options = ['headers' => ['Origin' => 'http://localhost'], 'json' => $body];
        $conflict = $client->request('POST', self::PATH, ['json' => ['mainPerson' => ['email' => ' A-CANARY@example.org ']]] + $options);
        self::assertSame(409, $conflict->getStatusCode());
        self::assertSame($mixed, $conflict->toArray(false)['customerId']);
        self::assertSame('account', $conflict->toArray(false)['violations'][0]['code']);
        $created = $client->request('POST', self::PATH, $options)->toArray();
        self::assertSame('record', $client->request('GET', self::PATH . '?q=z-canary')->toArray()['items'][0]['owner']);
        $base = self::PATH . '?q=canary&size=20&sort=email';
        $first = $client->request('GET', $base)->toArray();
        $db = self::db();
        $probe = self::createStub(\Doctrine\DBAL\Connection::class);
        $probe->method('convertToPHPValue')->willReturnCallback($db->convertToPHPValue(...));
        $probe->method('getDatabasePlatform')->willReturn($db->getDatabasePlatform());
        $probe->method('fetchAllAssociative')->willReturnCallback(static function (string $sql, array $params, array $types) use ($db, $created): array {
            $rows = $db->fetchAllAssociative($sql, $params, $types);
            $db->update('customer', ['status' => 'trash'], ['id' => $created['id']]);

            return $rows;
        });
        $people = new \App\Core\Customers\Infrastructure\Persistence\Person\DbalPeople($probe, new \App\Core\Shared\Infrastructure\Session\SessionRows($db), self::createStub(\App\Core\Mail\Application\ForgetMailRecords::class));
        $window = \App\Core\Shared\Application\AdminListWindow::read(['page' => '2'], 20);
        self::assertNotNull($window);
        $page = $people->page($window, 'canary', '', '', '', 'email', 'asc', true, false);
        self::assertSame([21, 1, 1], [$page['counts']['all'], $page['counts']['trash'], count($page['items'])]);
        $db->update('customer', ['status' => 'active'], ['id' => $created['id']]);
        self::assertSame([21, 2, 20], [$first['total'], $first['pages'], count($first['items'])]);
        self::assertSame(['legacy', $mixed], [$first['items'][0]['owner'], $first['items'][0]['id']]);
        self::assertSame(['trash'], $first['items'][0]['actions']);
        self::assertSame(['trash'], $first['items'][1]['actions']);
        self::assertSame(20, count(array_unique(array_column($first['items'], 'id'))));
        self::assertSame(1, $first['counts']['trash']);
        self::assertSame([$created['id']], array_column($client->request('GET', $base . '&page=2')->toArray()['items'], 'id'));
        self::assertSame([$trash], array_column($client->request('GET', $base . '&status=trash')->toArray()['items'], 'id'));
        self::assertSame(0, $client->request('GET', $base . '&kind=company')->toArray()['total']);
        self::assertSame(404, $client->request('GET', self::PATH . '/' . $mixed)->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/admin/legacy-customers/' . $mixed)->getStatusCode());
        self::assertSame(404, $client->request('POST', self::PATH . '/' . $created['id'] . '/share', $options)->getStatusCode());
        $company = $client->request('POST', self::PATH, ['json' => ['kind' => 'company', 'companyName' => 'Paper mill']] + $options)->toArray();
        $path = self::PATH . '/' . $company['id'];
        self::assertSame([], $client->request('GET', $path . '/contacts')->toArray()['items']);
        self::assertSame([], $client->request('GET', $path . '/addresses')->toArray()['items']);
        self::assertSame(200, $client->request('GET', $path . '/export?scope=company&version=' . $client->request('GET', $path)->toArray()['version'])->getStatusCode());
        $version = $company['version'];

        foreach (['trash', 'restore'] as $action) {
            $changed = $client->request('POST', $path . '/' . $action, ['json' => ['version' => $version]] + $options)->toArray();
            self::assertSame(++$version, $changed['version']);
        }
        self::assertSame([], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'));
        self::assertSame($before, $snapshot());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account'));
    }

    public function testRetainedAccountFieldsAreAbsentFromIndependentReadsAndWrites(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff('people@example.org'));
        $write = static fn (string $method, string $path, array $body): array => $client->request($method, $path, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->toArray();
        $company = $write('POST', self::PATH, ['companyName' => 'BÄCKER Müller', 'mainPerson' => ['email' => 'retained@example.org']]);
        $path = self::PATH . '/' . $company['id'];
        $id = $company['mainPerson']['id'];
        self::db()->insert('customer_account', ['id' => $id, 'person_id' => $id, 'status' => 'active', 'security_version' => 1, 'version' => 1, 'created_at' => '2031-03-01 10:00:00', 'last_login_at' => '2031-03-02 10:00:00']);
        $row = $client->request('GET', self::PATH . '?q=' . rawurlencode('bäcker müller'))->toArray()['items'][0];
        self::assertSame($company['id'], $row['id']);
        self::assertArrayNotHasKey('accountHolder', $row);
        $detail = $client->request('GET', $path)->toArray();
        $item = $client->request('GET', $path . '/persons')->toArray()['items'][0];
        $edited = $write('PATCH', $path, ['version' => 1, 'companyName' => 'New name']);
        $changed = $write('PATCH', $path . '/persons/' . $id, ['version' => 2, 'function' => 'Purchasing']);

        foreach ([$company['mainPerson'], $row['mainPerson'], $detail['mainPerson'], $item, $edited['mainPerson'], $changed['person']] as $person) {
            self::assertSame($id, $person['id']);
            self::assertSame([], array_intersect(['account', 'lastLoginAt', 'verifiedAt', 'invitedAt', 'invitationDelivery'], array_keys($person)));
        }
    }

    public function testEveryPersonAddressAndContactFindsTheSameCompany(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $staff = self::staff('people@example.org');
        self::signInAs($client, $staff);
        $write = static fn (string $method, string $path, array $body): \Symfony\Contracts\HttpClient\ResponseInterface => $client->request($method, $path, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        $company = $write('POST', self::PATH, ['companyName' => 'Workshop'])->toArray();
        $path = self::PATH . '/' . $company['id'];
        $version = 1;
        self::assertSame(422, $client->request('GET', self::PATH . '?sort=lastLogin')->getStatusCode());

        foreach (['030#123', '030x123', '/.'] as $invalid) {
            self::assertSame(422, $write('POST', $path . '/contacts', ['version' => $version, 'kind' => 'phone', 'value' => $invalid])->getStatusCode());
        }
        $matches = ['GROẞ GMBH', 'WEIẞ', 'River'];

        foreach (['King', 'River WEIẞ', 'North'] as $index => $surname) {
            $person = $write('POST', $path . '/persons', ['version' => $version++, 'lastName' => $surname])->toArray();
            $matches[] = $surname;
            $street = 'Mühlenweg ' . ($index + 1);
            self::assertSame(201, $write('POST', $path . '/addresses', ['version' => $version++, 'company' => 'Workshop', 'street' => $street, 'postalCode' => '41542', 'city' => 'Dormagen', 'country' => 'DE'])->getStatusCode());
            $matches[] = $street;

            foreach ([$person['id'], null] as $owner) {
                $phone = '4710' . $version;
                self::assertSame(201, $write('POST', $path . '/contacts', ['version' => $version++, 'kind' => 'phone', 'value' => '030/98.' . $phone, 'personId' => $owner])->getStatusCode());
                $matches[] = $phone;
                $matches[] = '030 98 ' . $phone;
            }
        }
        self::assertSame(200, $write('PATCH', $path, ['version' => $version++, 'companyName' => 'Workshop Ltd GROẞ GMBH'])->getStatusCode());
        $export = $client->request('GET', $path . '/export?scope=company&version=' . $client->request('GET', $path)->toArray()['version'])->toArray();
        self::assertCount(3, $export['persons']);
        self::assertCount(3, $export['contacts']);

        foreach ($matches as $value) {
            self::assertSame([$company['id']], array_column($client->request('GET', self::PATH . '?q=' . rawurlencode($value))->toArray()['items'], 'id'), $value);
            self::assertStringContainsString($value, json_encode($export, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE));
        }

        foreach (['030/98.4710' => [$company['id']], 'groß gmbh' => [$company['id']], 'weiß' => [$company['id']], 'river weiß' => [$company['id']], 'groß_g%' => []] as $query => $expected) {
            $items = $client->request('GET', self::PATH . '?q=' . rawurlencode($query))->toArray()['items'];
            self::assertSame($expected, array_column($items, 'id'), $query);
        }

        foreach (['trash', 'restore', 'trash'] as $action) {
            self::assertSame($company['customerNumber'], $write('POST', $path . '/' . $action, ['version' => $version++])->toArray()['customerNumber']);
        }
        self::assertSame(204, $write('DELETE', $path, ['version' => $version])->getStatusCode());
        self::assertNull(self::db()->fetchOne('SELECT owner_id FROM customer_number WHERE issued = ?', [$company['customerNumber']]));
    }

    public function testCompanyPeopleWithoutAnAccount(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $staff = self::staff('people@example.org');
        self::signInAs($client, $staff);
        $write = static fn (string $method, string $path, array $body): \Symfony\Contracts\HttpClient\ResponseInterface => $client->request($method, $path, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        $company = $write('POST', self::PATH, ['companyName' => 'Workshop'])->toArray();
        $path = self::PATH . '/' . $company['id'];
        $list = $path . '/persons';
        $read = static fn (): array => $client->request('GET', $list)->toArray();
        self::assertSame(['items' => [], 'total' => 0, 'max' => 50, 'version' => 1], $client->request('GET', $list)->toArray());
        self::signInAs($client, self::staff('visitor@example.org', profiles: [Profile::Contact]));
        self::assertSame(403, $client->request('GET', $list)->getStatusCode());
        self::assertSame(403, $write('POST', $list, ['version' => 1, 'lastName' => 'Denied'])->getStatusCode());
        self::signInAs($client, $staff);

        self::assertSame(400, $write('POST', $list, [['version' => 1, 'lastName' => 'Rejected']])->getStatusCode());
        self::assertSame(400, $write('POST', $list, ["\0name" => 'Rejected', 'version' => 1])->getStatusCode());
        self::assertSame(413, $write('POST', $list, ['version' => 1, 'lastName' => str_repeat('a', 4096)])->getStatusCode());

        foreach ([['lastName' => ''], ['source' => 'customer'], ['function' => str_repeat('a', 101)], ['sharedAt' => null]] as $invalid) {
            self::assertSame(422, $write('POST', $list, $invalid + ['lastName' => 'Rejected', 'version' => 1])->getStatusCode());
        }
        $first = $write('POST', $list, ['version' => 1, 'email' => 'first@example.org'])->toArray();
        self::assertSame([true, 2], [$first['person']['main'], $first['version']]);
        $second = $write('POST', $list, ['version' => 2, 'lastName' => 'SecondCanary', 'function' => ' Sales '])->toArray();
        self::assertSame('Sales', $second['person']['function']);
        $third = $write('POST', $list, ['version' => 3, 'lastName' => 'Third'])->toArray();
        $target = $list . '/' . $second['id'];
        $foreign = $write('POST', self::PATH, ['mainPerson' => ['lastName' => 'Foreign']])->toArray();
        $other = $list . '/' . $foreign['mainPerson']['id'];

        foreach ([['PATCH', $other, ['lastName' => 'Wrong']], ['POST', $other . '/main', []], ['DELETE', $other, []]] as [$method, $url, $fields]) {
            self::assertSame(404, $write($method, $url, ['version' => 4] + $fields)->getStatusCode());
        }
        self::assertSame(409, $write('PATCH', $path, ['version' => 4, 'kind' => 'person'])->getStatusCode());
        self::assertSame(409, $write('PATCH', $target, ['version' => 4, 'email' => 'First@Example.org'])->getStatusCode());
        self::assertSame(422, $write('PATCH', $target, ['version' => 4, 'verifiedAt' => null])->getStatusCode());
        self::assertSame(5, $write('PATCH', $target, ['version' => 4, 'function' => 'Purchasing'])->toArray()['version']);
        self::assertSame('version_conflict', $write('POST', $target . '/main', ['version' => 4])->toArray(false)['code']);
        self::assertSame(6, $write('POST', $target . '/main', ['version' => 5])->toArray()['version']);
        self::assertSame([$second['id'], $first['id'], $third['id']], array_column($read()['items'], 'id'));
        self::assertSame([true, false, false], array_column($read()['items'], 'main'));
        self::assertSame('Purchasing', $read()['items'][0]['function']);
        $found = $client->request('GET', self::PATH . '?q=first%40example.org')->toArray()['items'];
        self::assertSame([$company['id']], array_column($found, 'id'));
        self::assertSame(3, $found[0]['personCount']);
        self::assertStringContainsString('Purchasing', $client->request('GET', $path . '/export?scope=company&version=' . $client->request('GET', $path)->toArray()['version'])->getContent());

        foreach ([$second['id'], null] as $i => $owner) {
            self::assertSame(201, $write('POST', $path . '/contacts', ['version' => 6 + $i, 'kind' => 'phone', 'value' => '123', 'personId' => $owner])->getStatusCode());
        }
        self::assertSame(204, $write('DELETE', $target, ['version' => 8])->getStatusCode());
        self::assertSame([null], array_column($client->request('GET', $path . '/contacts')->toArray()['items'], 'personId'));
        self::assertSame($first['id'], $read()['items'][0]['id']);
        self::assertTrue($read()['items'][0]['main']);
        self::assertSame(204, $write('DELETE', $list . '/' . $third['id'], ['version' => 9])->getStatusCode());
        $private = $write('PATCH', $path, ['version' => 10, 'kind' => 'person'])->toArray();
        self::assertNull($private['companyName']);
        self::assertSame(409, $write('POST', $list, ['version' => 11, 'lastName' => 'Denied'])->getStatusCode());
        $back = $write('PATCH', $path, ['version' => 11, 'kind' => 'company', 'companyName' => 'Workshop'])->toArray();
        self::assertSame([$company['customerNumber'], $first['id']], [$back['customerNumber'], $back['mainPerson']['id']]);
        self::assertSame([], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account'));
    }

    public function testBothOwnersReserveNumbersEvenAfterErasure(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $staff = self::staff('numbers@example.org');
        $legacy = '/api/admin/legacy-customers/' . self::staff('number-owner@example.org', profiles: [Profile::Customer]);
        $options = ['headers' => ['Origin' => 'http://localhost']];
        $correct = static fn (string $path, int $version, string $number): int => $client->request('POST', $path . '/number', ['json' => ['version' => $version, 'customerNumber' => $number]] + $options)->getStatusCode();
        self::assertSame(401, $correct($legacy, 1, 'ABC'));
        self::signInAs($client, self::staff('numbers-reader@example.org', profiles: [Profile::Contact]));
        self::assertSame(403, $correct($legacy, 1, 'ABC'));
        self::signInAs($client, $staff);
        $account = $client->request('GET', $legacy)->toArray();
        $auto = $account['customerNumber'];
        self::assertMatchesRegularExpression('/^[0-9]+$/', $auto);
        self::assertGreaterThanOrEqual(10001, (int) $auto);
        $next = (string) ((int) $auto + 1);
        self::assertSame(204, $correct($legacy, $account['version'], $next));
        self::assertSame($next, $client->request('GET', $legacy)->toArray()['customerNumber']);
        $create = static fn (): array => $client->request('POST', self::PATH, ['json' => ['mainPerson' => ['lastName' => 'Postal']]] + $options)->toArray();
        $record = $create();
        self::assertNull($record['mainPerson']['email']);
        self::assertSame((string) ((int) $next + 1), $record['customerNumber']);
        $path = self::PATH . '/' . $record['id'];
        self::assertSame(422, $client->request('PATCH', $path, ['json' => ['version' => 1, 'mainPerson' => ['lastName' => null]]] + $options)->getStatusCode());

        foreach (['', 'a b', 'a/b', str_repeat('a', 21)] as $invalid) {
            self::assertSame(422, $correct($path, 1, $invalid));
        }

        foreach ([$next, $auto] as $reserved) {
            self::assertSame(409, $correct($path, 1, $reserved));
        }
        self::assertSame(204, $correct($path, 1, 'EX-42'));
        self::assertSame(409, $correct($path, 1, 'EX-43'));
        self::assertSame(2, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_number_change WHERE actor_id = ?', [$staff]));

        foreach ([$next => 'legacy', 'EX-42' => 'record'] as $query => $owner) {
            $result = $client->request('GET', self::PATH . '?sort=number&q=' . $query)->toArray();
            self::assertSame([$owner, (string) $query], [$result['items'][0]['owner'], $result['items'][0]['customerNumber']]);
        }

        foreach ([$legacy => $next, $path => 'EX-42'] as $ownerPath => $expected) {
            self::assertSame($expected, $client->request('GET', $ownerPath . '/export?version=2&scope=person')->toArray()['customerNumber']);
        }
        $trash = $client->request('POST', $path . '/trash', ['json' => ['version' => 2]] + $options)->toArray();
        self::assertSame('EX-42', $trash['customerNumber']);
        self::assertSame(204, $client->request('DELETE', $path, ['json' => ['version' => $trash['version']]] + $options)->getStatusCode());
        self::assertSame(409, $correct(self::PATH . '/' . $create()['id'], 1, 'EX-42'));
        self::assertNull(self::db()->fetchOne("SELECT owner_id FROM customer_number WHERE issued = 'EX-42'"));
        self::assertSame([], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'));
    }

    /** @param array<array-key, mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): \Symfony\Component\HttpKernel\KernelInterface
    {
        return new \App\Tests\Support\TodayKernel('test', true);
    }
}
