<?php

declare(strict_types=1);

namespace App\Tests\Functional\Customers;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The contact details of both areas and a person of a company without an address (#2860; plan 31, R-31-113, R-31-119,
 * R-31-131, R-31-136, AK-31-37 and AK-31-41).
 */
#[Group('critical')]
final class ContactDetailTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    private const string EMAIL = 'carla@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    /** @var array{customer: string, person: string} */
    private array $carla;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        $this->carla = self::customerWith(self::EMAIL);
        self::signInAs($this->client, self::staff('operator@example.org'));
        self::assertSame(200, self::customerSignIn($this->client, self::EMAIL)->getStatusCode());
    }

    public function testBothSidesKeepContactDetailsAndTheCustomerSeesOnlyWhatIsTheirsOrShared(): void
    {
        $hidden = $this->byStaff('POST', '', ['version' => 1, 'personId' => null, 'kind' => 'mobile', 'value' => ' +49 170 1 ', 'label' => 'Desk']);
        self::assertSame([201, 2], [$hidden->getStatusCode(), $hidden->toArray()['version']]);
        $hidden = $hidden->toArray()['id'];
        self::assertSame([], $this->own()['items'], 'What staff enter stays hidden.');
        $mine = $this->ownWrite('POST', '', ['version' => $this->own()['version'], 'of' => 'person', 'kind' => 'email', 'value' => 'Private@Example.org']);
        self::assertSame(201, $mine->getStatusCode());
        self::assertSame([['id' => $mine->toArray()['id'], 'of' => 'person', 'kind' => 'email', 'value' => 'private@example.org', 'label' => null]], $this->own()['items']);

        // A hidden one is unknown to every write of the customer.
        foreach (['PATCH' => ['version' => $this->own()['version'], 'label' => 'x'], 'DELETE' => ['version' => $this->own()['version']]] as $method => $body) {
            self::assertSame(404, $this->ownWrite($method, '/' . $hidden, $body)->getStatusCode(), $method);
        }
        self::assertSame(200, $this->post('/api/admin/customers/' . $this->carla['customer'] . '/share', ['revision' => 3, 'personIds' => [], 'company' => false, 'addressIds' => [], 'contactIds' => [$hidden]])->getStatusCode());
        self::assertSame(['customer', 'person'], array_column($this->own()['items'], 'of'));
        // A change by staff hides it again.
        self::assertSame(200, $this->byStaff('PATCH', '/' . $hidden, ['version' => 4, 'value' => '+49 170 2'])->getStatusCode());
        self::assertSame(['person'], array_column($this->own()['items'], 'of'));
        [$first] = $this->book()['items'];
        self::assertSame(['id' => $hidden, 'personId' => null, 'kind' => 'mobile', 'value' => '+49 170 2', 'label' => 'Desk', 'source' => 'staff', 'sharedAt' => null], \array_slice($first, 0, 7));

        self::assertSame(409, $this->byStaff('DELETE', '/' . $hidden, ['version' => 4])->getStatusCode());
        self::assertSame(204, $this->byStaff('DELETE', '/' . $hidden, ['version' => 5])->getStatusCode());
        self::assertSame(1, $this->book()['total']);
    }

    public function testWrongValuesForeignIdsAndTheTwentyFirstAreRefused(): void
    {
        foreach ([['email', 'nobody', 'value', 'invalid'], ['phone', 'call me', 'value', 'invalid'], ['fax', '()', 'value', 'digits'], ['mobile', '', 'value', 'required'], ['pager', '1', 'kind', 'invalid'], ['phone', str_repeat('1', 31), 'value', 'too_long']] as [$kind, $value, $field, $code]) {
            $refused = $this->byStaff('POST', '', ['version' => 1, 'personId' => null, 'kind' => $kind, 'value' => $value]);
            self::assertSame([422, [['field' => $field, 'code' => $code]]], [$refused->getStatusCode(), $refused->toArray(false)['violations']], $kind . ' ' . $value);
        }
        $other = self::customerWith('other@example.org', null);
        self::assertSame(404, $this->byStaff('POST', '', ['version' => 1, 'personId' => $other['person'], 'kind' => 'phone', 'value' => '1'])->getStatusCode());
        self::assertSame(404, $this->byStaff('PATCH', '/' . Uuid::v7()->toRfc4122(), ['version' => 1, 'label' => 'x'])->getStatusCode());

        for ($version = 1; $version <= 100; ++$version) {
            self::assertSame(201, $this->byStaff('POST', '', ['version' => $version, 'personId' => $this->carla['person'], 'kind' => 'phone', 'value' => (string) $version])->getStatusCode());
        }
        $full = $this->byStaff('POST', '', ['version' => 101, 'personId' => null, 'kind' => 'phone', 'value' => '101']);
        self::assertSame([422, [['field' => 'contacts', 'code' => 'limit']]], [$full->getStatusCode(), $full->toArray(false)['violations']]);
        // Hidden entries also consume the shared allowance.
        self::assertSame(422, $this->ownWrite('POST', '', ['version' => $this->own()['version'], 'of' => 'person', 'kind' => 'phone', 'value' => '102'])->getStatusCode());
        self::assertSame(422, $this->ownWrite('POST', '', ['version' => $this->own()['version'], 'of' => 'somebody', 'kind' => 'phone', 'value' => '23'])->getStatusCode());
    }

    public function testACustomerComesWithContactDetailsAndAPersonOfACompanyWithoutAnAddress(): void
    {
        $company = $this->post('/api/admin/customers', ['companyName' => 'Example Ltd', 'mainPerson' => ['lastName' => 'Desk', 'email' => ''], 'contacts' => [['kind' => 'email', 'value' => 'Info@Example.org', 'label' => '']]]);
        self::assertSame(201, $company->getStatusCode());
        $company = $company->toArray();
        self::assertSame([null, 'Desk'], [$company['mainPerson']['email'], $company['mainPerson']['lastName']]);
        [$detail] = $this->client->request('GET', '/api/admin/customers/' . $company['id'] . '/contacts')->toArray()['items'];
        self::assertSame([null, 'info@example.org', null], [$detail['personId'], $detail['value'], $detail['label']]);

        $refused = $this->post('/api/admin/customers', ['mainPerson' => ['email' => 'p@example.org'], 'contacts' => [['kind' => 'phone', 'value' => 'x']]]);
        self::assertSame([422, [['field' => 'contacts.0.value', 'code' => 'invalid']]], [$refused->getStatusCode(), $refused->toArray(false)['violations']]);
        $refused = $this->post('/api/admin/customers', ['mainPerson' => ['email' => 'p@example.org'], 'contacts' => array_fill(0, 6, ['kind' => 'phone', 'value' => '1'])]);
        self::assertSame([422, [['field' => 'contacts', 'code' => 'limit']]], [$refused->getStatusCode(), $refused->toArray(false)['violations']]);
        // A surname suffices for creation. The same rule applies on conversion.
        self::assertSame(422, $this->post('/api/admin/customers', ['mainPerson' => ['firstName' => 'Nobody']])->getStatusCode());
        self::assertSame(201, $this->post('/api/admin/customers', ['mainPerson' => ['lastName' => 'Nobody']])->getStatusCode());
        $added = $this->write('PATCH', '/api/admin/customers/' . $company['id'], ['version' => 1, 'mainPerson' => ['email' => 'desk@example.org']])->toArray();
        self::assertSame('desk@example.org', $added['mainPerson']['email']);
        $cleared = $this->write('PATCH', '/api/admin/customers/' . $company['id'], ['version' => 2, 'mainPerson' => ['email' => null]])->toArray();
        self::assertSame([3, null], [$cleared['version'], $cleared['mainPerson']['email']]);
        $private = $this->write('PATCH', '/api/admin/customers/' . $company['id'], ['version' => 3, 'kind' => 'person', 'companyName' => null])->toArray();
        self::assertSame([$company['id'], $company['customerNumber'], 4, 'person', 'Desk', null], [$private['id'], $private['customerNumber'], $private['version'], $private['kind'], $private['mainPerson']['lastName'], $private['mainPerson']['email']]);
    }

    /** R-31-136: a block of an address keeps its name while a contact detail holds it. */
    public function testABlockedAddressThatOnlyAContactDetailHoldsIsForgottenWithIt(): void
    {
        $id = $this->byStaff('POST', '', ['version' => 1, 'personId' => null, 'kind' => 'email', 'value' => 'blocked@example.org'])->toArray()['id'];
        self::db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => 'blocked@example.org', 'reason' => 'bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-04 09:00:00']);
        $named = static fn (): int => (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_suppression WHERE address = ?', ['blocked@example.org']);

        self::assertSame(200, $this->byStaff('PATCH', '/' . $id, ['version' => 2, 'label' => 'Office'])->getStatusCode());
        self::assertSame(1, $named());
        self::assertSame(204, $this->byStaff('DELETE', '/' . $id, ['version' => 3])->getStatusCode());
        self::assertSame(0, $named());
    }

    /**
     * The handbook's way for a private customer whose mistyped address a stranger has registered with: the address of an
     * accepted account cannot be corrected, so the customer goes over a company and back.
     */
    public function testAWrongAddressThatHasAnAccountIsReplacedOverACompanyAndTheAddressBookStays(): void
    {
        $path = '/api/admin/customers/' . $this->carla['customer'];
        $address = ['version' => 1, 'lastName' => 'Customer', 'street' => 'Home Street 1', 'postalCode' => '41542', 'city' => 'Dormagen', 'country' => 'DE'];
        self::assertSame(201, $this->post($path . '/addresses', $address)->getStatusCode());
        $refused = $this->write('PATCH', $path, ['version' => 2, 'mainPerson' => ['email' => 'right@example.org']]);
        self::assertSame([422, [['field' => 'email', 'code' => 'has_account']]], [$refused->getStatusCode(), $refused->toArray(false)['violations']]);

        self::assertSame(200, $this->write('PATCH', $path, ['version' => 2, 'kind' => 'company', 'companyName' => 'Carla Customer'])->getStatusCode());
        self::assertSame(204, $this->write('DELETE', $path . '/persons/' . $this->carla['person'], ['version' => 3])->getStatusCode());
        $added = $this->write('PATCH', $path, ['version' => 4, 'mainPerson' => ['email' => 'right@example.org', 'lastName' => 'Customer']]);
        self::assertSame(200, $added->getStatusCode());
        $private = $this->write('PATCH', $path, ['version' => 5, 'kind' => 'person'])->toArray();
        self::assertSame(['person', null, 'right@example.org', null], [$private['kind'], $private['companyName'], $private['mainPerson']['email'], $private['mainPerson']['account']]);
        self::assertSame(1, $this->client->request('GET', $path . '/addresses')->toArray()['total']);
    }

    /** AK-31-41: a change that happens while the list is read must not be covered by the version of the answer. */
    public function testTheVersionOfTheCustomerBelongsToTheItemsOfTheSameAnswer(): void
    {
        $id = $this->ownWrite('POST', '', ['version' => $this->own()['version'], 'of' => 'person', 'kind' => 'phone', 'value' => '1'])->toArray()['id'];
        $elsewhere = static fn (): int|string => self::db()->executeStatement('UPDATE customer_contact SET value = ? WHERE id = ?', ['2', $id]);
        self::assertInstanceOf(PersonKernel::class, self::$kernel);
        // Right before a second read of the list, should there be one; else after the answer.
        $fault = self::$kernel->statementFault();
        $fault->reach(['~FROM customer_contact~', '~FROM customer_contact~'], $elsewhere);
        $seen = $this->own();
        self::assertSame('1', $seen['items'][0]['value']);

        if (!$fault->met()) {
            $fault->reach(['~never~'], $elsewhere);
            $elsewhere();
        }
        self::assertSame(409, $this->ownWrite('PATCH', '/' . $id, ['version' => $seen['version'], 'value' => '3'])->getStatusCode());
        self::assertSame('2', self::db()->fetchOne('SELECT value FROM customer_contact WHERE id = ?', [$id]));
    }

    /** R-31-131: a share with one detail of another customer shares nothing, and a repeated share raises nothing. */
    public function testAShareIsAllOrNothingAndRepeatsWithoutAChange(): void
    {
        $add = fn (int $version, ?string $person, string $label): string => $this->byStaff('POST', '', ['version' => $version, 'personId' => $person, 'kind' => 'phone', 'value' => '+49 1', 'label' => $label])->toArray()['id'];
        $companys = $add(1, null, 'Reception');
        $own = $add(2, $this->carla['person'], 'Home');
        $other = self::customerWith('other@example.org', null);
        $foreign = $this->post('/api/admin/customers/' . $other['customer'] . '/contacts', ['version' => 1, 'personId' => null, 'kind' => 'phone', 'value' => '9'])->toArray()['id'];
        $address = $this->post('/api/admin/customers/' . $this->carla['customer'] . '/addresses', ['version' => 3, 'lastName' => 'Customer', 'street' => 'Home Street 1', 'postalCode' => '41542', 'city' => 'Dormagen', 'country' => 'DE'])->toArray()['id'];
        $share = fn (int $revision, array $contacts): ResponseInterface => $this->post('/api/admin/customers/' . $this->carla['customer'] . '/share', ['revision' => $revision, 'personIds' => [$this->carla['person']], 'company' => false, 'addressIds' => [$address], 'contactIds' => $contacts]);
        $stored = static fn (): array => [
            (int) self::db()->fetchOne('SELECT SUM(revision) FROM customer'),
            (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_contact WHERE shared_at IS NOT NULL'),
            (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_address WHERE shared_at IS NOT NULL'),
            (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_person WHERE shared_at IS NOT NULL'),
        ];
        $before = $stored();

        self::assertSame(404, $share(4, [$own, $foreign])->getStatusCode());
        self::assertSame($before, $stored());
        self::assertSame([], $this->own()['items']);

        self::assertSame(5, $share(4, [$own])->toArray()['version']);
        $after = $stored();
        self::assertSame(5, $share(5, [$own])->toArray()['version']);
        self::assertSame($after, $stored());
        // Two equal numbers: the person sees the one that was chosen, with its label and as their own.
        self::assertSame([['id' => $own, 'of' => 'person', 'kind' => 'phone', 'value' => '+49 1', 'label' => 'Home']], $this->own()['items']);
        self::assertNotSame($companys, $own);
    }

    /** AK-31-41: what the signed-in person is refused leaves the stored state as it was. */
    public function testWhatThePersonIsRefusedChangesNothing(): void
    {
        $add = fn (array $fields): ResponseInterface => $this->ownWrite('POST', '', $fields + ['version' => $this->own()['version'], 'of' => 'person', 'kind' => 'phone', 'value' => '1']);
        $stored = static fn (): array => [self::db()->fetchAllAssociative('SELECT id, kind, value, label FROM customer_contact ORDER BY id'), (int) self::db()->fetchOne('SELECT SUM(revision) FROM customer')];
        $opened = $this->own()['version'];
        $id = $add([])->toArray()['id'];
        $before = $stored();

        foreach (['POST' => '', 'PATCH' => '/' . $id, 'DELETE' => '/' . $id] as $method => $suffix) {
            $body = ['version' => $opened] + match ($method) {
                'POST'  => ['of' => 'person', 'kind' => 'phone', 'value' => '2'],
                'PATCH' => ['value' => '2'],
                default => [],
            };
            $stale = $this->ownWrite($method, $suffix, $body);
            self::assertSame([409, 'version_conflict'], [$stale->getStatusCode(), $stale->toArray(false)['code']], $method);
        }

        foreach ([['pager', '1', 'kind'], ['phone', 'call me', 'value'], ['email', 'nobody', 'value']] as [$kind, $value, $field]) {
            foreach ([$add(['kind' => $kind, 'value' => $value]), $this->ownWrite('PATCH', '/' . $id, ['version' => $this->own()['version'], 'kind' => $kind, 'value' => $value])] as $refused) {
                self::assertSame([422, [['field' => $field, 'code' => 'invalid']]], [$refused->getStatusCode(), $refused->toArray(false)['violations']], $kind . ' ' . $value);
            }
        }
        self::assertSame($before, $stored());

        for ($count = 2; $count <= 100; ++$count) {
            self::assertSame(201, $add(['value' => (string) $count])->getStatusCode());
        }
        $before = $stored();
        $full = $add(['value' => '101']);
        self::assertSame([422, [['field' => 'contacts', 'code' => 'limit']]], [$full->getStatusCode(), $full->toArray(false)['violations']]);
        self::assertSame($before, $stored());
    }

    /** The security log names the new detail and also what was refused before anything was read, never a value. */
    public function testTheSecurityLogNamesTheNewDetailAndEveryRefusal(): void
    {
        $lines = static function (): array {
            $log = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $log);
            $found = array_values(array_filter(array_column(array_map(static fn (LogRecord $record): array => ['context' => $record->context], $log->getRecords()), 'context'), static fn (array $context): bool => str_starts_with($context['event'] ?? '', 'customer_contact_')));
            $log->clear();

            return $found;
        };
        $lines();
        $id = $this->byStaff('POST', '', ['version' => 1, 'personId' => null, 'kind' => 'phone', 'value' => '555 0001'])->toArray()['id'];
        $added = $lines();
        self::assertSame([['customer_contact_added', 'success', $id]], array_map(static fn (array $line): array => [$line['event'], $line['result'], $line['contactId']], $added));
        $this->byStaff('PATCH', '/' . $id, ['version' => 2, 'value' => 'canary']);
        $refused = $lines();
        self::assertSame([['customer_contact_changed', 'failure', $id]], array_map(static fn (array $line): array => [$line['event'], $line['result'], $line['contactId']], $refused));
        self::assertStringNotContainsString('canary', json_encode($refused, \JSON_THROW_ON_ERROR));
        self::assertStringNotContainsString('555 0001', json_encode($added, \JSON_THROW_ON_ERROR));
    }

    /** @param array<mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** @return array<string, mixed> */
    private function own(): array
    {
        return $this->client->request('GET', '/api/customer/contacts')->toArray();
    }

    /** @return array<string, mixed> */
    private function book(): array
    {
        return $this->client->request('GET', '/api/admin/customers/' . $this->carla['customer'] . '/contacts')->toArray();
    }

    /** @param array<string, mixed> $body */
    private function ownWrite(string $method, string $suffix, array $body): ResponseInterface
    {
        // A test sends more writes than one account may in ten minutes.
        self::db()->executeStatement('DELETE FROM rate_limit_states');

        return $this->write($method, '/api/customer/contacts' . $suffix, $body);
    }

    /** @param array<string, mixed> $body */
    private function byStaff(string $method, string $suffix, array $body): ResponseInterface
    {
        return $this->write($method, '/api/admin/customers/' . $this->carla['customer'] . '/contacts' . $suffix, $body);
    }

    /** @param array<string, mixed> $body */
    private function post(string $path, array $body): ResponseInterface
    {
        return $this->write('POST', $path, $body);
    }

    /** @param array<string, mixed> $body */
    private function write(string $method, string $path, array $body): ResponseInterface
    {
        return $this->client->request($method, $path, [
            'headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'],
            'body'    => json_encode($body, \JSON_THROW_ON_ERROR),
        ]);
    }
}
