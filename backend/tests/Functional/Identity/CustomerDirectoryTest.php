<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\AccountComments;
use App\Core\Identity\Application\AccountExportBudget;
use App\Core\Identity\Application\AccountRecordSet;
use App\Core\Identity\Application\ExportOwnAccount;
use App\Core\Identity\Application\Invitations;
use App\Core\Identity\Application\LiveOwnAccount;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\PasswordResetRequests;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Application\SignedInDevices;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Application\MailHistory;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\InterferingLockStore;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TodayKernel;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use Monolog\Logger;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class CustomerDirectoryTest extends ApiTestCase
{
    use StaffAccounts;

    private const int CUSTOMER_COUNT = 26;
    private const string ADDRESS = 'customer-canary@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;
    private string $admin;
    private string $customer;
    private string $mixed;
    private string $pending;
    private string $trash;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $container = self::getContainer();
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
        $container->get(SettingsSeeder::class)->seed();
        $this->admin = self::staff('operator@example.org');
        $this->customer = self::staff(self::ADDRESS, profiles: [Profile::Customer]);
        $this->mixed = self::staff('mixed@example.org', profiles: [Profile::Contact, Profile::Customer]);
        $now = $container->get(Clock::class)->now();
        $pending = User::registered(Uuid::v7()->toRfc4122(), EmailAddress::fromString('registered@example.org'), 'Name 50%_!', 'pl', $now);
        $expired = User::registered(Uuid::v7()->toRfc4122(), EmailAddress::fromString('expired@example.org'), null, 'pl', $now);
        $expired->expireRegistration();
        $container->get(Users::class)->add($pending);
        $container->get(Users::class)->add($expired);
        $container->get(Invitations::class)->add(Invitation::issue(
            Uuid::v7()->toRfc4122(),
            $pending,
            hash('sha256', 'registration-link-canary'),
            $now->modify('+48 hours'),
            null,
            $now,
            LinkPurpose::Confirm,
        ));
        $container->get(EntityManagerInterface::class)->flush();
        $this->pending = $pending->id;
        $this->trash = $expired->id;
        self::signInAs($this->client, $this->admin);
    }

    public function testAdminReadsTheExistingCustomersLegacyAddressBook(): void
    {
        $db = self::db();
        $id = Uuid::v7()->toRfc4122();
        $revision = Uuid::v7()->toRfc4122();
        $db->insert('legacy_customer', ['user_id' => $this->customer, 'revision' => $revision]);
        $db->insert('legacy_customer_address', [
            'id'     => $id, 'user_id' => $this->customer, 'created_at' => '2031-03-01 10:00:00',
            'postal' => '{"name":"Existing","street":"High Street","postalCode":"01234","city":"Bath","country":"GB"}',
        ]);
        $db->update('legacy_customer', ['default_id' => $id], ['user_id' => $this->customer]);
        $book = $this->client->request('GET', '/api/admin/customers/' . $this->customer . '/addresses')->toArray();
        self::assertSame($revision, $book['version']);
        self::assertSame($id, $book['items'][0]['id']);
        self::assertSame('Existing', $book['items'][0]['name']);
    }

    public function testServerPagingKeepsKindsFiltersCountsAndStableOrderingTogether(): void
    {
        $ids = [];

        for ($index = 0; $index < self::CUSTOMER_COUNT; ++$index) {
            $ids[] = self::staff(sprintf('page-%02d@example.org', $index), profiles: [Profile::Customer]);
        }
        sort($ids);
        $url = '/api/admin/customers?q=page-&size=20&sort=created';
        $first = $this->client->request('GET', $url)->toArray();
        $last = $this->client->request('GET', $url . '&page=2')->toArray();
        self::assertSame($ids, array_merge(array_column($first['items'], 'id'), array_column($last['items'], 'id')));
        self::assertSame([26, 2, 2, 20, 6], [$last['total'], $last['page'], $last['pages'], $last['size'], count($last['items'])]);
        self::assertSame(['all' => 26, 'active' => 26, 'pending' => 0, 'deactivated' => 0, 'trash' => 0], $last['counts']);
        self::assertSame([], $this->client->request('GET', $url . '&page=999999')->toArray()['items']);

        foreach ([20, 25, 50, 100] as $size) {
            $page = $this->client->request('GET', '/api/admin/customers?q=page-&size=' . $size)->toArray();
            self::assertCount(min($size, self::CUSTOMER_COUNT), $page['items']);
        }
        $default = $this->client->request('GET', '/api/admin/customers')->toArray();
        self::assertSame([1, 25, 29], [$default['page'], $default['size'], $default['total']]);
        $filtered = $this->client->request('GET', '/api/admin/customers?locale=pl&status=pending')->toArray();
        self::assertSame([$this->pending], array_column($filtered['items'], 'id'));
        self::assertNull($filtered['items'][0]['invitation'], 'A registration confirmation is not an invitation.');
        self::assertNull($filtered['items'][0]['invitedAt']);
        self::assertSame(['all' => 1, 'active' => 0, 'pending' => 1, 'deactivated' => 0, 'trash' => 1], $filtered['counts']);
        $literal = $this->client->request('GET', '/api/admin/customers?q=' . rawurlencode('50%_!'))->toArray();
        self::assertSame([$this->pending], array_column($literal['items'], 'id'));
        $trash = $this->client->request('GET', '/api/admin/customers?status=trash')->toArray();
        self::assertSame([$this->trash], array_column($trash['items'], 'id'));
        self::assertSame('pending', $trash['items'][0]['restorationStatus']);
        self::assertTrue($trash['items'][0]['registered']);
        self::assertTrue($trash['items'][0]['registrationExpired']);
        $staff = $this->client->request('GET', '/api/admin/users?size=25')->toArray();
        self::assertSame([$this->admin, $this->mixed], array_column($staff['items'], 'id'));
    }

    public function testFactsReuseInvitationDeliveryAndNeverReturnCredentials(): void
    {
        $container = self::getContainer();
        $now = $container->get(Clock::class)->now();
        $user = User::pending(
            Uuid::v7()->toRfc4122(),
            EmailAddress::fromString('invited@example.org'),
            [Profile::Customer],
            'Invited',
            'en',
            $now,
        );
        $container->get(Users::class)->add($user);
        $link = Invitation::issue(Uuid::v7()->toRfc4122(), $user, hash('sha256', 'secret-link-canary'), $now->modify('+48 hours'), $this->admin, $now);
        $container->get(Invitations::class)->add($link);
        $container->get(EntityManagerInterface::class)->flush();
        $response = $this->client->request('GET', '/api/admin/customers/' . $user->id);
        self::assertSame(200, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $facts = $response->toArray();
        self::assertFalse($facts['registered']);
        self::assertSame($now->format(DATE_ATOM), $facts['invitedAt']);
        self::assertSame('open', $facts['invitation']['state']);
        self::assertNull($facts['invitation']['delivery']);
        self::assertNull($facts['confirmedAt']);

        foreach (['secret-link-canary', 'passwordHash', 'securityVersion', 'tokenHash'] as $secret) {
            self::assertStringNotContainsString($secret, $response->getContent());
        }
        $user = $container->get(Users::class)->byId($user->id) ?? throw new \LogicException('The invited customer is missing.');
        $link = $container->get(Invitations::class)->byId($link->id) ?? throw new \LogicException('The invitation is missing.');
        $link->accept($user, $now);
        $user->activate('private-password-hash');
        $container->get(Users::class)->save($user);
        $later = $now->modify('+1 day');
        $change = Invitation::emailChange(
            Uuid::v7()->toRfc4122(),
            $user,
            EmailAddress::fromString('unconfirmed-change-canary@example.org'),
            hash('sha256', 'email-change-token-canary'),
            $later->modify('+48 hours'),
            $later,
            'account',
        );
        $container->get(Invitations::class)->add($change);
        $container->get(EntityManagerInterface::class)->flush();
        $confirmed = $this->client->request('GET', '/api/admin/customers/' . $user->id);
        self::assertSame($now->format(DATE_ATOM), $confirmed->toArray()['invitedAt']);
        self::assertSame($now->format(DATE_ATOM), $confirmed->toArray()['confirmedAt']);
        self::assertStringNotContainsString('unconfirmed-change-canary', $confirmed->getContent());
        self::assertStringNotContainsString('email-change-token-canary', $confirmed->getContent());
        $mixed = $this->client->request('GET', '/api/admin/customers/' . $this->mixed)->toArray();
        self::assertSame(['ROLE_CONTACT', 'ROLE_CUSTOMER'], $mixed['profiles']);

        foreach ([$this->admin, Uuid::v7()->toRfc4122(), 'malformed'] as $id) {
            self::assertSame(404, $this->client->request('GET', '/api/admin/customers/' . $id)->getStatusCode());
        }
    }

    public function testInvalidFiltersFailBeforeReturningRows(): void
    {
        $queries = [
            'size=10', 'size=101', 'page=0', 'page=1000000', 'size[]=25', 'q[]=name', 'locale[]=pl',
            'locale=xx', 'status=unknown', 'sort=profiles', 'direction=sideways', 'q=' . str_repeat('a', 201),
        ];

        foreach ($queries as $query) {
            $response = $this->client->request('GET', '/api/admin/customers?' . $query);
            self::assertSame(422, $response->getStatusCode(), $query);
            self::assertSame('validation', $response->toArray(false)['code']);
            self::assertStringNotContainsString(self::ADDRESS, $response->getContent(false));
        }
    }

    public function testPermissionsProtectListDetailAndExportIncludingWithTheModuleOff(): void
    {
        $paths = [
            '/api/admin/customers',
            '/api/admin/customers/' . $this->customer,
            '/api/admin/customers/' . $this->customer . '/export',
        ];
        $this->client->getKernelBrowser()->getCookieJar()->clear();

        foreach ($paths as $path) {
            self::assertSame(401, $this->client->request('GET', $path)->getStatusCode());
        }
        $editor = self::staff('editor@example.org', profiles: [Profile::Editorial]);
        self::signInAs($this->client, $editor);

        foreach ([true, false] as $active) {
            self::getContainer()->get(ModuleStates::class)->save('customers', $active);

            foreach ($paths as $path) {
                $response = $this->client->request('GET', $path);
                self::assertSame(403, $response->getStatusCode(), $path);
                self::assertStringNotContainsString(self::ADDRESS, $response->getContent(false));
            }
        }
        self::getContainer()->get(ModuleStates::class)->save('customers', true);
        self::signInAs($this->client, $this->customer);

        foreach ($paths as $path) {
            self::assertSame(403, $this->client->request('GET', $path)->getStatusCode());
        }
    }

    public function testOffModuleRetainsAccessRequestsDataAndStaffAccessWhileFeaturePathsStayUnavailable(): void
    {
        $before = self::db()->fetchAllAssociative('SELECT * FROM app_user ORDER BY id');
        self::getContainer()->get(ModuleStates::class)->save('customers', false);
        $actions = self::getContainer()->get(PermissionCatalog::class)->actionsFor(Profile::Admin);
        self::assertContains('customers.read', $actions);
        self::assertContains('customers.delete', $actions);
        self::assertNotContains('customers.write', $actions);
        self::assertNotContains('customers.invite', $actions);
        self::assertSame(200, $this->client->request('GET', '/api/admin/users?size=25')->getStatusCode());
        $page = $this->client->request('GET', '/api/admin/customers')->toArray();
        self::assertSame(3, $page['total']);

        foreach ([$this->customer, $this->trash] as $id) {
            self::assertSame(200, $this->client->request('GET', '/api/admin/customers/' . $id)->getStatusCode());
            self::assertSame(200, $this->client->request('GET', '/api/admin/customers/' . $id . '/export')->getStatusCode());
        }

        self::assertSame(['mutated' => false], $this->client->request('GET', '/api/account')->toArray());
        self::assertSame(404, $this->client->request('GET', '/api/admin/customers/unknown/deep')->getStatusCode());
        self::assertSame(404, $this->client->request('POST', '/api/account/comments')->getStatusCode());
        self::assertSame($before, self::db()->fetchAllAssociative('SELECT * FROM app_user ORDER BY id'));
        self::getContainer()->get(ModuleStates::class)->save('customers', true);
        self::assertSame(3, $this->client->request('GET', '/api/admin/customers')->toArray()['total']);
    }

    /** The export of today's customers waits for the lock of the account, and the right can end meanwhile (#2511). */
    public function testAnExportOnItsWayWhenTheRightEndsHoldsNothing(): void
    {
        $container = self::getContainer();
        $store = new InterferingLockStore(AcceptInvitation::lockKey($this->customer), fn (): int|string => self::db()->executeStatement("UPDATE app_user SET status = 'deactivated' WHERE id = ?", [$this->admin]));
        $container->set(ExportOwnAccount::class, new ExportOwnAccount(
            $container->get(LiveOwnAccount::class),
            $container->get(AccountExportBudget::class),
            $container->get(SignedInDevices::class),
            $container->get(Invitations::class),
            $container->get(MailHistory::class),
            $container->get(Clock::class),
            new LockFactory($store),
            $container->get('monolog.logger.security'),
            $container->get(PasswordResetRequests::class),
            $container->get(AccountComments::class),
            $container->get(AccountRecordSet::class),
        ));
        $refused = $this->client->request('GET', '/api/admin/customers/' . $this->customer . '/export');

        self::assertSame([1, 401], [$store->acquired, $refused->getStatusCode()]);
        self::assertStringNotContainsString(self::ADDRESS, $refused->getContent(false));
    }

    public function testExportUsesTheOwnDataAllowlistAnActorBudgetAndAnIdOnlyAudit(): void
    {
        $log = new TestHandler();
        $logger = self::getContainer()->get('monolog.logger.security');
        self::assertInstanceOf(Logger::class, $logger);
        $logger->pushHandler($log);
        $url = '/api/admin/customers/' . $this->customer . '/export';
        $response = $this->client->request('GET', $url);
        self::assertSame(200, $response->getStatusCode());
        self::assertSame('attachment; filename="customer-account.json"', $response->getHeaders()['content-disposition'][0]);
        self::assertSame('nosniff', $response->getHeaders()['x-content-type-options'][0]);
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $data = $response->toArray();
        self::assertSame(self::ADDRESS, $data['email']);
        self::assertSame([
            'email', 'name', 'language', 'profiles', 'createdAt', 'confirmedAt', 'lastSignInAt', 'devices', 'messages', 'comments',
        ], array_keys($data));
        self::assertSame([], $data['comments']);
        self::assertSame(['Customer'], $data['profiles']);
        self::assertStringNotContainsString('operator@example.org', $response->getContent());
        self::assertStringNotContainsString('hash-of:', $response->getContent());
        $records = array_values(array_filter(
            $log->getRecords(),
            static fn (LogRecord $record): bool => 'account_exported' === ($record->context['event'] ?? null),
        ));
        self::assertCount(1, $records);
        self::assertSame($this->admin, $records[0]->context['actorId']);
        self::assertSame($this->customer, $records[0]->context['userId']);
        self::assertSame('success', $records[0]->context['result']);
        self::assertStringNotContainsString(self::ADDRESS, json_encode($records[0]->context, JSON_THROW_ON_ERROR));

        for ($attempt = 1; $attempt < AccountExportBudget::LIMIT; ++$attempt) {
            $id = 0 === $attempt % 2 ? $this->customer : $this->mixed;
            self::assertSame(200, $this->client->request('GET', '/api/admin/customers/' . $id . '/export')->getStatusCode());
        }
        $limited = $this->client->request('GET', $url);
        self::assertSame(429, $limited->getStatusCode());
        self::assertSame('rate_limited', $limited->toArray(false)['code']);
        self::assertArrayHasKey('retry-after', $limited->getHeaders(false));
        self::assertSame(404, $this->client->request('GET', '/api/admin/customers/' . $this->admin . '/export')->getStatusCode());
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
}
