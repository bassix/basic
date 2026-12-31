<?php

declare(strict_types=1);

namespace App\Tests\Functional\Customers;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Customers\Application\AddressBook;
use App\Core\Customers\Application\AddressStore;
use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\CustomerActions;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\FiberLockStore;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Security\Core\Exception\AuthenticationCredentialsNotFoundException;

final class AddressAccountScopeTest extends ApiTestCase
{
    use StaffAccounts;

    private const array POSTAL = ['name' => 'First', 'street' => 'High Street', 'city' => 'Bath', 'country' => 'GB', 'postalCode' => '01234'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;
    private FiberLockStore $locks;
    private string $id;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $container = self::getContainer();
        $this->locks = new FiberLockStore();
        $container->set('app.limiter_lock_factory', new LockFactory($this->locks));
        $container->set(AccountErasureLedger::class, new AccountErasureRecorder());
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
        $container->get(SettingsSeeder::class)->seed();
        $container->get(ModuleStates::class)->save('customers', true);
        $this->id = self::staff('scope@example.invalid', profiles: [Profile::Customer]);
        self::signInAs($this->client, $this->id);

        foreach (['First', 'Second'] as $name) {
            $version = $this->client->request('GET', '/api/me/addresses')->toArray()['version'];
            $this->client->request('POST', '/api/me/addresses', [
                'headers' => ['Origin' => 'http://localhost'],
                'json'    => ['version' => $version, 'name' => $name] + self::POSTAL,
            ])->toArray();
        }
        self::assertSame(2, $container->get(AddressStore::class)->count($this->id));
        self::assertSame(2, (int) self::db()->fetchOne('SELECT COUNT(*) FROM legacy_customer_address WHERE user_id = ?', [$this->id]));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_address'));
    }

    public function testOwnClosureErasesBothAddresses(): void
    {
        $response = $this->client->request('POST', '/api/account/close', [
            'headers' => ['Origin' => 'http://localhost'], 'json' => ['password' => self::PASSWORD],
        ]);
        self::assertSame(204, $response->getStatusCode());
        self::assertSame(0, self::getContainer()->get(AddressStore::class)->count($this->id));
    }

    public function testStaffWithoutCustomerReadCannotSeeAddresses(): void
    {
        self::signInAs($this->client, self::staff('editor@example.invalid', profiles: [Profile::Editorial]));
        self::assertSame(403, $this->client->request('GET', '/api/admin/customers/' . $this->id . '/addresses')->getStatusCode());
    }

    public function testWriteWaitingForStaffDeletionCannotRecreateAddresses(): void
    {
        $container = self::getContainer();
        $admin = self::staff('operator@example.invalid');
        $actions = $container->get(CustomerActions::class);
        $users = $container->get(Users::class);
        $store = $container->get(AddressStore::class);
        $body = ['version' => $store->get($this->id)->version] + self::POSTAL;
        $actions->run($admin, $this->id, 'trash', ['version' => $users->byId($this->id)?->version()]);
        $version = $users->byId($this->id)?->version();
        $this->locks->pauseAt = AcceptInvitation::lockKey($this->id);
        $delete = new \Fiber(fn () => $actions->run($admin, $this->id, 'delete', ['version' => $version]));
        $write = new \Fiber(fn () => $container->get(AddressBook::class)->write('create', null, $body));
        self::assertSame('paused', $delete->start());
        self::assertSame('waiting', $write->start());
        $delete->resume();
        self::assertNull($users->byId($this->id));

        try {
            $write->resume();
            self::fail('A deleted account accepted an address.');
        } catch (AuthenticationCredentialsNotFoundException) {
            self::assertSame(0, $store->count($this->id));
            self::assertSame('', $store->get($this->id)->version);
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }
}
