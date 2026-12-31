<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\CustomerActions;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\CustomerTestPermissions;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TodayKernel;
use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Event\PostLoadEventArgs;
use Doctrine\ORM\Events;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class CustomerActionsTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;
    private string $admin;
    private string $customer;
    private string $mixed;
    private AccountErasureRecorder $ledger;
    private CustomerTestPermissions $permissions;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $container = self::getContainer();
        $this->permissions = new CustomerTestPermissions($container->get(ModuleGate::class));
        $container->set(PermissionCatalog::class, $this->permissions);
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
        $container->get(SettingsSeeder::class)->seed();
        $this->admin = self::staff('operator@example.org');
        $this->customer = self::staff('customer-canary@example.org', profiles: [Profile::Customer]);
        $this->mixed = self::staff('mixed@example.org', profiles: [Profile::Contact, Profile::Customer]);
        $this->ledger = new AccountErasureRecorder();
        $container->set(AccountErasureLedger::class, $this->ledger);
        self::signInAs($this->client, $this->admin);
    }

    public function testEditIsVersionedWithoutEndingSessionsAndStaleWritesChangeNothing(): void
    {
        $before = $this->account($this->customer);
        $saved = $this->send('PATCH', '/' . $this->customer, [
            'version' => $before->version(), 'displayName' => '  Customer  ', 'locale' => 'pl',
        ]);
        self::assertSame(200, $saved->getStatusCode());
        self::assertSame('Customer', $saved->toArray()['displayName']);
        self::assertSame('pl', $saved->toArray()['locale']);
        self::assertGreaterThan($before->version(), $saved->toArray()['version']);
        self::assertSame($before->securityVersion(), $this->account($this->customer)->securityVersion());
        $stale = $this->send('POST', '/' . $this->customer . '/deactivate', ['version' => $before->version()]);
        self::assertSame(409, $stale->getStatusCode());
        self::assertSame('version_conflict', $stale->toArray(false)['code']);
        self::assertSame('active', $this->account($this->customer)->status()->value);
        self::assertSame($saved->toArray()['version'], $stale->toArray(false)['currentVersion']);
    }

    public function testLifecycleKeepsPasswordPriorStateAndSendsOnlyTheRequestedNotice(): void
    {
        $password = $this->account($this->customer)->passwordHash();
        self::assertSame(200, $this->action('deactivate')->getStatusCode());
        self::assertSame('deactivated', $this->account($this->customer)->status()->value);
        self::assertSame(200, $this->action('reactivate')->getStatusCode());
        self::assertSame(0, $this->mailCount('account-reactivated'));
        self::assertSame(200, $this->action('deactivate')->getStatusCode());
        self::assertSame(200, $this->action('reactivate', ['notify' => true])->getStatusCode());
        self::assertSame(1, $this->mailCount('account-reactivated'));
        self::assertSame(200, $this->action('trash')->getStatusCode());
        $bulkTrash = $this->send('POST', '/bulk/trash', [
            'items' => [['id' => $this->mixed, 'version' => $this->account($this->mixed)->version()]],
        ]);
        self::assertSame(200, $bulkTrash->getStatusCode());
        self::assertSame('ok', $bulkTrash->toArray()['results'][0]['status']);
        self::assertSame('active', $this->account($this->customer)->restorationStatus()?->value);
        self::assertSame(200, $this->action('restore')->getStatusCode());
        self::assertSame('active', $this->account($this->customer)->status()->value);
        self::assertSame($password, $this->account($this->customer)->passwordHash());
        self::assertSame(1, $this->mailCount('account-reactivated'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$this->customer]));
    }

    public function testStaffRowsAreRefusedInSingleBulkAndDirectCallsWithoutTheMatchingStaffPermission(): void
    {
        $this->permissions->limited = true;

        foreach (['deactivate', 'reactivate', 'trash', 'restore', 'delete', 'invite', 'edit'] as $action) {
            $input = ['version' => $this->account($this->mixed)->version()];

            if ('edit' === $action) {
                $input += ['displayName' => 'forbidden', 'locale' => 'en'];
            }

            try {
                self::getContainer()->get(CustomerActions::class)->run($this->admin, $this->mixed, $action, $input);
                self::fail('Mixed rows need the matching staff action.');
            } catch (Rejected $refusal) {
                self::assertSame(Rejection::StaffAccess, $refusal->reason);
            }
        }
        $response = $this->send('POST', '/' . $this->mixed . '/deactivate', ['version' => $this->account($this->mixed)->version()]);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame('staff_access', $response->toArray(false)['code']);
        $bulk = $this->send('POST', '/bulk/deactivate', ['items' => [
            ['id' => $this->mixed, 'version' => $this->account($this->mixed)->version()],
            ['id' => $this->customer, 'version' => $this->account($this->customer)->version()],
        ]])->toArray();
        self::assertSame(['staff_access', null], array_map(static fn (array $row): ?string => $row['code'] ?? null, $bulk['results']));
        self::assertSame(['failed', 'ok'], array_column($bulk['results'], 'status'));
        self::assertSame('active', $this->account($this->mixed)->status()->value);
        self::assertSame('deactivated', $this->account($this->customer)->status()->value);
    }

    public function testBulkValidatesItsWholeEnvelopeAndReturnsEveryRowIncludingStaleAndOwnRows(): void
    {
        $version = $this->account($this->customer)->version();
        $item = ['id' => $this->customer, 'version' => $version];
        $invalid = $this->send('POST', '/bulk/trash', ['items' => (object) [$item]]);
        self::assertSame(422, $invalid->getStatusCode());
        self::assertSame('validation', $invalid->toArray(false)['code']);

        self::assertSame(422, $this->send('POST', '/bulk/trash', ['items' => [$item, $item]])->getStatusCode());
        self::assertSame('active', $this->account($this->customer)->status()->value);
        $bulk = $this->send('POST', '/bulk/trash', ['items' => [
            ['id' => $this->admin, 'version' => $this->account($this->admin)->version()],
            ['id' => $this->customer, 'version' => $version + 10],
            ['id' => $this->mixed, 'version' => $this->account($this->mixed)->version()],
        ]])->toArray()['results'];
        self::assertSame(['not_found', 'version_conflict', null], array_map(static fn (array $row): ?string => $row['code'] ?? null, $bulk));
        self::assertSame('trash', $this->account($this->mixed)->status()->value);
        self::assertSame('active', $this->account($this->customer)->status()->value);
    }

    public function testDeleteRequiresTrashAndErasesOwnedMailIncludingAnOlderAddress(): void
    {
        self::assertSame(409, $this->send('DELETE', '/' . $this->customer, ['version' => $this->account($this->customer)->version()])->getStatusCode());
        $container = self::getContainer();
        $at = $container->get(Clock::class)->now();
        $mail = MailIntent::queue('account-email-changed', 'old-address-record', 'customer', 'former@example.org', [
            'request' => ['fields' => ['accountOwnerId' => $this->customer]],
        ], $at);
        $container->get(EntityManagerInterface::class)->persist($mail);
        $container->get(EntityManagerInterface::class)->flush();
        $identity = $container->get(\App\Core\Identity\Application\FindAccount::class)($this->customer);
        self::assertNotNull($identity);
        self::db()->insert('app_session', [
            'sess_id'       => 'erasure-session',
            'sess_data'     => serialize(\App\Core\Identity\Presentation\Security\StaffUser::of($identity)),
            'sess_time'     => $at->getTimestamp(),
            'sess_lifetime' => 3600,
        ], ['sess_data' => \Doctrine\DBAL\ParameterType::LARGE_OBJECT]);
        self::assertSame(200, $this->action('trash')->getStatusCode());
        self::assertSame(204, $this->send('DELETE', '/' . $this->customer, ['version' => $this->account($this->customer)->version()])->getStatusCode());
        self::assertNull($container->get(Users::class)->byId($this->customer));
        self::assertSame([$this->customer], $this->ledger->recorded);
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM app_session WHERE sess_id = 'erasure-session'"));
        $row = self::db()->fetchAssociative('SELECT address, payload FROM mail_intent WHERE id = ?', [$mail->id]);
        self::assertIsArray($row);
        self::assertStringStartsWith('anonymized:', $row['address']);
        self::assertNull($row['payload']);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE user_id = ?', [$this->customer]));
    }

    public function testErasureReplayRemovesAnActiveRestoredAccountAndIsIdempotentWhileTheModuleIsOff(): void
    {
        $this->ledger->ids = [$this->customer];
        self::getContainer()->get(ModuleStates::class)->save('customers', false);
        $replay = self::getContainer()->get(ReplayAccountErasures::class);
        $log = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $log);
        $log->clear();
        self::assertSame(1, $replay('private-ledger'));
        self::assertSame(0, $replay('private-ledger'));
        // The second pass finds nobody and says so: an id the replay does not know is not reported as erased (#2506).
        $lines = array_values(array_filter($log->getRecords(), static fn (LogRecord $record): bool => 'user_deleted' === ($record->context['event'] ?? null)));
        self::assertSame(
            [['success', $this->customer, 'Account erasure replayed.'], ['not_found', $this->customer, 'Account erasure replayed, nobody has this id.']],
            array_map(static fn (LogRecord $record): array => [$record->context['result'], $record->context['userId'], $record->message], $lines),
        );
        self::assertNull(self::getContainer()->get(Users::class)->byId($this->customer));
        self::assertNotNull(self::getContainer()->get(Users::class)->byId($this->admin));
    }

    public function testAnUnavailableLedgerLeavesTheTrashedAccountAndItsDataIntact(): void
    {
        self::assertSame(200, $this->action('trash')->getStatusCode());
        $version = $this->account($this->customer)->version();
        $this->ledger->fail = true;

        try {
            self::getContainer()->get(CustomerActions::class)->run($this->admin, $this->customer, 'delete', ['version' => $version]);
            self::fail('Erasure must not succeed without a durable ledger append.');
        } catch (\RuntimeException $error) {
            self::assertSame('The ledger is unavailable.', $error->getMessage());
        }
        self::assertSame('trash', self::db()->fetchOne('SELECT status FROM app_user WHERE id = ?', [$this->customer]));
        self::assertSame([], $this->ledger->recorded);
    }

    public function testMixedOwnAccountAndTheLastAdministratorStayProtected(): void
    {
        $admin = $this->account($this->admin);
        $admin->assign([Profile::Admin, Profile::Customer]);
        self::getContainer()->get(Users::class)->save($admin);
        self::signInAs($this->client, $this->admin);
        $input = ['version' => $this->account($this->admin)->version()];
        $own = $this->send('POST', '/' . $this->admin . '/trash', $input);
        self::assertSame(409, $own->getStatusCode());
        self::assertSame('own_account', $own->toArray(false)['code']);
        $actor = self::staff('delegated@example.org', profiles: [Profile::Contact]);
        $this->permissions->grants = ['admin.access', 'customers.write', 'users.deactivate'];
        self::signInAs($this->client, $actor);
        $last = $this->send('POST', '/' . $this->admin . '/deactivate', $input);
        self::assertSame(409, $last->getStatusCode());
        self::assertSame('last_admin', $last->toArray(false)['code']);
        $bulk = $this->send('POST', '/bulk/deactivate', ['items' => [['id' => $this->admin] + $input]])->toArray();
        self::assertSame('last_admin', $bulk['results'][0]['code']);
        self::assertSame('active', $this->account($this->admin)->status()->value);
    }

    public function testAFailedAccountReadKeepsTheEarlierResultAndStopsTheBatch(): void
    {
        $a = $this->customer;
        $b = $this->mixed;
        $c = self::staff('later@example.org', profiles: [Profile::Customer]);
        $items = array_map(fn (string $id): array => ['id' => $id, 'version' => $this->account($id)->version()], [$a, $b, $c]);
        $listener = new readonly class($b) {
            public function __construct(private string $id)
            {
            }

            public function postLoad(PostLoadEventArgs $event): void
            {
                $user = $event->getObject();

                if ($user instanceof User && $this->id === $user->id) {
                    // A separate connection keeps the test transaction usable after the driver error.
                    DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true])->fetchOne('SELECT 1 FROM app_user');
                }
            }
        };
        $events = self::getContainer()->get(EntityManagerInterface::class)->getEventManager();
        $events->addEventListener(Events::postLoad, $listener);

        try {
            $results = self::getContainer()->get(CustomerActions::class)->bulk($this->admin, 'deactivate', ['items' => $items]);
        } finally {
            $events->removeEventListener(Events::postLoad, $listener);
        }

        self::assertSame('deactivated', $this->account($a)->status()->value);
        self::assertSame('active', $this->account($b)->status()->value);
        self::assertSame('active', $this->account($c)->status()->value);
        self::assertSame([
            ['id' => $a, 'status' => 'ok'],
            ['id' => $b, 'status' => 'failed', 'code' => 'store_unavailable'],
            ['id' => $c, 'status' => 'failed', 'code' => 'store_unavailable'],
        ], $results);
    }

    public function testRememberedMixedWritesRefuseBeforeChangingARow(): void
    {
        $input = ['version' => $this->account($this->mixed)->version()];
        $results = self::getContainer()->get(CustomerActions::class)->bulk(
            $this->admin,
            'deactivate',
            ['items' => [['id' => $this->mixed] + $input]],
            fresh: false,
        );
        self::assertSame('password_confirmation_required', $results[0]['code'] ?? null);
        self::assertSame('active', $this->account($this->mixed)->status()->value);
    }

    public function testModuleSwitchRequiresConfirmationAndOffKeepsErasureButBlocksFeatureMutations(): void
    {
        $path = '/api/admin/modules/customers';
        $headers = ['Origin' => 'http://localhost'];
        self::assertSame(422, $this->client->request('PUT', $path, ['headers' => $headers, 'json' => ['active' => false]])->getStatusCode());
        self::assertSame(200, $this->client->request('PUT', $path, [
            'headers' => $headers, 'json' => ['active' => false, 'confirmed' => true],
        ])->getStatusCode());
        self::assertSame(404, $this->action('deactivate')->getStatusCode());
        self::assertSame(200, $this->action('trash')->getStatusCode());
        self::assertSame(404, $this->action('restore')->getStatusCode());
        self::assertSame(404, $this->send('POST', '/bulk/restore', [
            'items' => [['id' => $this->customer, 'version' => $this->account($this->customer)->version()]],
        ])->getStatusCode());
        self::assertSame(200, $this->send('POST', '/bulk/delete', [
            'items' => [['id' => $this->customer, 'version' => $this->account($this->customer)->version()]],
        ])->getStatusCode());
        self::assertSame(200, $this->client->request('GET', '/api/admin/customers')->getStatusCode());
        self::assertSame(200, $this->client->request('GET', '/api/admin/users')->getStatusCode());
        self::assertNull(self::getContainer()->get(Users::class)->byId($this->customer));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        // Today's handlers of `/api/admin/customers/**` are tested here. In the second run of the identity tests
        // (`TEST_CUSTOMER_MODEL=person`) the person model serves these paths and has its own tests, so this class
        // stays on today's model (plan 31, R-31-106).
        return new TodayKernel('test', true);
    }

    /** @param array<string, mixed> $extra */
    private function action(string $action, array $extra = []): ResponseInterface
    {
        return $this->send('POST', '/' . $this->customer . '/' . $action, ['version' => $this->account($this->customer)->version()] + $extra);
    }

    /** @param array<string, mixed> $body */
    private function send(string $method, string $suffix, array $body): ResponseInterface
    {
        return $this->client->request($method, '/api/admin/customers' . $suffix, [
            'headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'],
            'json'    => $body,
        ]);
    }

    private function account(string $id): User
    {
        return self::getContainer()->get(Users::class)->byId($id) ?? throw new \LogicException('The fixture account is missing.');
    }

    private function mailCount(string $occasion): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE occasion = ?', [$occasion]);
    }
}
