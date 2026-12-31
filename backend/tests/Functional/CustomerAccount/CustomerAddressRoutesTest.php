<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\InterferingLockStore;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The routes of the customer's own address book (#2826): what guards them, and what the version of the list tells. The
 * rules of the book itself are proven on the same routes in `PersonAddressTest`.
 */
#[Group('critical')]
final class CustomerAddressRoutesTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    private const string PATH = '/api/customer/addresses';

    private const string EMAIL = 'carla@example.org';

    private const array HOME = ['lastName' => 'Customer', 'street' => 'Home Street 1', 'postalCode' => '41542', 'city' => 'Dormagen', 'country' => 'DE'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    /** @var array{customer: string, person: string, account: ?string} */
    private array $carla;

    /** What another process does the moment the next write takes the customer's lock. */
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
    }

    /** A write of staff to a hidden address raises the revision; the customer must not be able to tell. */
    public function testOnlyAChangeTheCustomerSeesDisturbsTheirWrite(): void
    {
        $this->signIn();
        $mine = $this->write('POST', '', ['version' => $this->version(), ...self::HOME])->toArray()['id'];
        $opened = $this->version();

        foreach (['staff adds an address' => 1, 'staff adds another' => 2] as $case => $rows) {
            $this->byStaff('customer_address', ['id' => '00000000-0000-7000-8000-00000000000' . $rows, 'customer_id' => $this->carla['customer'], 'source' => 'staff', 'created_at' => '2031-03-02 10:00:00', 'updated_at' => '2031-03-02 10:00:00', 'postal' => json_encode(self::HOME, \JSON_THROW_ON_ERROR)]);
            self::assertSame($opened, $this->version(), $case . ': the version names nothing hidden.');
        }
        $own = $this->write('PATCH', '/' . $mine, ['version' => $opened, 'city' => 'Neuss']);
        self::assertSame(200, $own->getStatusCode(), 'Hidden writes between read and write.');
        self::assertSame(3, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_address'), 'Nothing is lost on either side.');
        $seen = $this->version();
        self::assertSame($own->toArray()['version'], $seen);
        self::assertNotSame($opened, $seen);

        // Staff share one of them: now the customer sees a change, and their old version is stale.
        self::db()->executeStatement("UPDATE customer_address SET shared_at = '2031-03-03 10:00:00' WHERE id = '00000000-0000-7000-8000-000000000001'");
        $late = $this->write('PATCH', '/' . $mine, ['version' => $seen, 'city' => 'Late']);
        self::assertSame([409, 'version_conflict', $this->version()], [$late->getStatusCode(), $late->toArray(false)['code'], $late->toArray(false)['currentVersion']]);
        self::assertSame(200, $this->write('PATCH', '/' . $mine, ['version' => $this->version(), 'city' => 'Ulm'])->getStatusCode());
    }

    /** @return iterable<string, array{string}> */
    public static function endings(): iterable
    {
        yield 'staff end all sessions' => ['UPDATE customer_account SET security_version = security_version + 1'];

        yield 'staff deactivate the account' => ["UPDATE customer_account SET status = 'deactivated'"];
    }

    #[DataProvider('endings')]
    public function testAWriteOnItsWayWhenTheSessionEndsChangesNothing(string $ending): void
    {
        $this->signIn();
        $version = $this->version();
        $this->meanwhile = static fn (): int|string => self::db()->executeStatement($ending);

        $refused = $this->write('POST', '', ['version' => $version, ...self::HOME]);

        self::assertNull($this->meanwhile, 'The ending came while the write was under way.');
        self::assertSame([401, 'sign_in_required'], [$refused->getStatusCode(), $refused->toArray(false)['code']]);
        self::assertSame([0, 1], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_address'), (int) self::db()->fetchOne('SELECT revision FROM customer')]);
    }

    public function testTheRoutesNeedTheCustomersSessionTheOwnOriginAndTheModule(): void
    {
        $writes = [['POST', ''], ['PATCH', '/00000000-0000-7000-8000-000000000009'], ['DELETE', '/00000000-0000-7000-8000-000000000009'], ['POST', '/00000000-0000-7000-8000-000000000009/default']];
        $refused = function (int $status, string $why) use ($writes): void {
            self::assertSame($status, $this->client->request('GET', self::PATH)->getStatusCode(), $why);

            foreach ($writes as [$method, $suffix]) {
                self::assertSame($status, $this->write($method, $suffix, ['version' => 1, 'for' => ['billing']])->getStatusCode(), $why . ' ' . $method . $suffix);
            }
        };
        $refused(401, 'no session');
        self::signInAs($this->client, self::staff('operator@example.org'));
        $refused(401, 'a staff session');
        $this->client->getKernelBrowser()->getCookieJar()->clear();
        $this->signIn();
        $foreign = $this->write('POST', '', ['version' => $this->version(), ...self::HOME], 'https://evil.example');
        self::assertSame(403, $foreign->getStatusCode());
        self::assertSame(413, $this->write('POST', '', ['version' => 1, ...self::HOME, 'line2' => str_repeat('x', 5000)])->getStatusCode());
        self::assertStringContainsString('no-store', (string) $this->client->request('GET', self::PATH)->getHeaders()['cache-control'][0]);
        self::getContainer()->get(ModuleStates::class)->save(ModuleRegistry::CUSTOMER_ACCOUNT, false);
        $refused(404, 'module off');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_address'), 'Nothing was written.');
    }

    /** A name that begins with U+0000 fits a list but no object, so only the reading as objects refuses it. */
    public function testABodyThatCannotBeReadAsAnObjectIsABadRequest(): void
    {
        $this->signIn();
        $id = '/00000000-0000-7000-8000-000000000009';

        foreach ([['POST', ''], ['PATCH', $id], ['DELETE', $id], ['POST', $id . '/default']] as [$method, $suffix]) {
            foreach (['{"\u0000version":1}', '{"version":1,"for":{"\u0000":"billing"}}'] as $body) {
                $refused = $this->client->request($method, self::PATH . $suffix, ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'], 'body' => $body]);
                self::assertSame(400, $refused->getStatusCode(), $method . $suffix . ' ' . $body);
            }
        }
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_address'), 'Nothing was written.');
    }

    public function testAnAccountMakesSixtyWritesInTenMinutes(): void
    {
        $this->signIn();

        for ($number = 1; $number <= 60; ++$number) {
            self::assertSame(422, $this->write('POST', '', [])->getStatusCode(), 'write ' . $number);
        }
        $spent = $this->write('POST', '', ['version' => $this->version(), ...self::HOME]);
        self::assertSame(429, $spent->getStatusCode());
        self::assertArrayHasKey('retry-after', $spent->getHeaders(false));
        self::assertSame(200, $this->client->request('GET', self::PATH)->getStatusCode(), 'Reading is no write.');
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    private function signIn(): void
    {
        self::assertSame(200, self::customerSignIn($this->client, self::EMAIL)->getStatusCode());
    }

    /**
     * A row as staff would leave it, with the revision their write raises.
     *
     * @param array<string, mixed> $row
     */
    private function byStaff(string $table, array $row): void
    {
        self::db()->insert($table, $row);
        self::db()->executeStatement('UPDATE customer SET revision = revision + 1');
    }

    private function version(): int
    {
        return $this->client->request('GET', self::PATH)->toArray()['version'];
    }

    /** @param array<string, mixed> $body */
    private function write(string $method, string $suffix, array $body, string $origin = self::SITE): ResponseInterface
    {
        return $this->client->request($method, self::PATH . $suffix, [
            'headers' => ['Origin' => $origin, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'],
            'body'    => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR),
        ]);
    }
}
