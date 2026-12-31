<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\CheckInvitation;
use App\Core\Identity\Application\Invitations;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\StaffAccess;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\LeakedPasswordStub;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TodayKernel;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\BrowserKit\Cookie;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class CustomerInvitationTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;
    private string $admin;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $this->admin = self::staff('operator@example.org');
        self::signInAs($this->client, $this->admin);
        LeakedPasswordStub::reset();
    }

    #[\Override]
    protected function tearDown(): void
    {
        LeakedPasswordStub::reset();
        parent::tearDown();
    }

    public function testInvitationCreatesOnlyCustomerRightsAndResendRevokesThePreviousLink(): void
    {
        $response = $this->send('/customers/invitations', ['email' => 'New@Example.org', 'displayName' => 'New customer']);
        self::assertSame(201, $response->getStatusCode());
        $item = $response->toArray();
        self::assertSame(['ROLE_CUSTOMER'], $item['profiles']);
        self::assertSame('en', $item['locale']);
        self::assertSame('pending', $item['status']);
        self::assertFalse($item['registered']);
        self::assertSame('queued', $item['invitation']['delivery']);
        $id = $item['id'];
        self::assertSame([$this->admin], array_column($this->client->request('GET', '/api/admin/users')->toArray()['items'], 'id'));
        $oldToken = $this->token($id);
        $oldLink = self::getContainer()->get(Invitations::class)->latestFor($id);
        self::assertNotNull($oldLink);
        $renewed = $this->send('/customers/' . $id . '/invite', ['version' => $item['version']]);
        self::assertSame(200, $renewed->getStatusCode());
        self::assertGreaterThan($item['version'], $renewed->toArray()['version']);
        self::assertNotNull(self::getContainer()->get(Invitations::class)->byId($oldLink->id)?->revokedAt());

        try {
            self::getContainer()->get(CheckInvitation::class)('invitation-test', $oldToken);
            self::fail('The replaced link must be dead.');
        } catch (Rejected $refusal) {
            self::assertSame(Rejection::LinkInvalid, $refusal->reason);
        }
        $token = $this->token($id);
        self::getContainer()->get(ModuleStates::class)->save('customers', false);

        try {
            self::getContainer()->get(AcceptInvitation::class)('invitation-test', $token, 'a new and sufficiently long password');
            self::fail('A customer invitation cannot activate while the module is off.');
        } catch (Rejected $refusal) {
            self::assertSame(Rejection::LinkInvalid, $refusal->reason);
        }
        self::assertNull($this->account('new@example.org')->passwordHash());
        self::getContainer()->get(ModuleStates::class)->save('customers', true);
        self::getContainer()->get(AcceptInvitation::class)('invitation-test', $token, 'a new and sufficiently long password');
        self::assertSame('active', $this->account('new@example.org')->status()->value);
        self::assertNotNull($this->account('new@example.org')->passwordHash());
        self::assertSame($this->admin, $this->client->request('GET', '/api/me')->toArray()['id']);
    }

    public function testExistingCustomerStaffAndTrashHaveAuthorisedConflictIdsAndCannotBeReinvited(): void
    {
        $customer = self::staff('customer@example.org', profiles: [Profile::Customer]);
        $staff = self::staff('staff@example.org', profiles: [Profile::Contact]);
        $trash = self::staff('trash@example.org', 'trash', [Profile::Customer]);
        $before = self::db()->fetchAllAssociative('SELECT * FROM app_user ORDER BY id');

        foreach (['customer' => $customer, 'staff' => $staff, 'trash' => $trash] as $kind => $id) {
            $response = $this->send('/customers/invitations', ['email' => $kind . '@example.org']);
            self::assertSame(409, $response->getStatusCode());
            self::assertSame('account_exists', $response->toArray(false)['code']);
            self::assertSame($id, $response->toArray(false)['accountId']);
            self::assertSame([['field' => 'email', 'code' => $kind]], $response->toArray(false)['violations']);
        }
        $conflict = $this->send('/users/invitations', ['email' => 'customer@example.org', 'profiles' => ['ROLE_CONTACT']]);
        self::assertSame(409, $conflict->getStatusCode());
        self::assertSame('account_exists', $conflict->toArray(false)['code']);
        self::assertSame($customer, $conflict->toArray(false)['accountId']);
        self::assertSame($before, self::db()->fetchAllAssociative('SELECT * FROM app_user ORDER BY id'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testAssigningStaffRightsEndsSessionsAndQueuesTheStaffNoticeAndOwnCustomerAdditionIsTheOnlyException(): void
    {
        $id = self::staff('customer@example.org', profiles: [Profile::Customer]);
        $version = $this->account('customer@example.org')->securityVersion();
        $profileView = $this->client->request('GET', '/api/admin/users/' . $id . '/profiles');
        self::assertSame(200, $profileView->getStatusCode());
        self::assertSame(['ROLE_CUSTOMER'], $profileView->toArray()['profiles']);
        self::assertStringContainsString('no-store', $profileView->getHeaders()['cache-control'][0]);
        $response = $this->client->request('PATCH', '/api/admin/users/' . $id . '/profiles', [
            'headers' => ['Origin' => 'http://localhost'], 'json' => ['profiles' => ['ROLE_CONTACT', 'ROLE_CUSTOMER']],
        ]);
        self::assertSame(200, $response->getStatusCode());
        self::assertGreaterThan($version, $this->account('customer@example.org')->securityVersion());
        self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'staff-access-granted'"));
        $own = $this->client->request('PATCH', '/api/admin/users/' . $this->admin . '/profiles', [
            'headers' => ['Origin' => 'http://localhost'], 'json' => ['profiles' => ['ROLE_ADMIN', 'ROLE_CUSTOMER']],
        ]);
        self::assertSame(200, $own->getStatusCode());
        self::assertSame($this->admin, $this->client->request('GET', '/api/me')->toArray()['id']);
        $forbidden = $this->client->request('PATCH', '/api/admin/users/' . $this->admin . '/profiles', [
            'headers' => ['Origin' => 'http://localhost'], 'json' => ['profiles' => ['ROLE_CUSTOMER']],
        ]);
        self::assertSame(409, $forbidden->getStatusCode());
        self::assertSame('own_account', $forbidden->toArray(false)['code']);
    }

    public function testOwnCustomerAdditionRotatesThisSessionAndEndsTheOtherSession(): void
    {
        $other = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $other->disableReboot();
        self::signInAs($other, $this->admin);
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $before = $jar->get(LoginTest::COOKIE);
        self::assertInstanceOf(Cookie::class, $before);
        $oldId = $before->getValue();
        $response = $this->client->request('PATCH', '/api/admin/users/' . $this->admin . '/profiles', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['profiles' => ['ROLE_ADMIN', 'ROLE_CUSTOMER']],
        ]);
        self::assertSame(200, $response->getStatusCode());
        $renewed = $jar->get(LoginTest::COOKIE);
        self::assertInstanceOf(Cookie::class, $renewed);
        self::assertNotSame($oldId, $renewed->getValue());
        $me = $this->client->request('GET', '/api/me')->toArray();
        self::assertSame(['ROLE_ADMIN', 'ROLE_CUSTOMER'], $me['profiles']);
        self::assertSame(401, $other->request('GET', '/api/me')->getStatusCode());
        $devices = self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$this->admin]);
        self::assertSame(1, (int) $devices);
        $oldRows = self::db()->fetchOne('SELECT COUNT(*) FROM app_session WHERE sess_id = ?', [$oldId]);
        self::assertSame(0, (int) $oldRows);
        $jar->clear();
        $jar->set($before);
        self::assertSame(401, $this->client->request('GET', '/api/me')->getStatusCode());
    }

    public function testOwnCustomerAdditionCannotRenewAStaleSessionRevision(): void
    {
        $version = $this->account('operator@example.org')->securityVersion();
        $access = self::getContainer()->get(StaffAccess::class);

        try {
            $access->changeProfiles(
                $this->admin,
                $this->admin,
                ['profiles' => ['ROLE_ADMIN', 'ROLE_CUSTOMER']],
                $version - 1,
            );
            self::fail('An outdated session must not gain a renewed identity.');
        } catch (Rejected $refusal) {
            self::assertSame(Rejection::OwnAccount, $refusal->reason);
        }
        self::assertSame($version, $this->account('operator@example.org')->securityVersion());
        $me = $this->client->request('GET', '/api/me')->toArray();
        self::assertSame(['ROLE_ADMIN'], $me['profiles']);
        $devices = self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$this->admin]);
        self::assertSame(1, (int) $devices);
    }

    public function testClosedRegistrationAndForgedProfilesCreateNoAccountAndNoMail(): void
    {
        $response = $this->send('/customers/invitations', ['email' => 'new@example.org', 'profiles' => ['ROLE_ADMIN']]);
        self::assertSame(422, $response->getStatusCode());
        $site = self::getContainer()->get(SiteRepository::class);
        $settings = $site->settings() ?? throw new \LogicException('The seeded settings are missing.');
        $settings->changeRegistration('off');
        $site->saveSettings($settings);
        $response = $this->send('/customers/invitations', ['email' => 'new@example.org']);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame('registration_closed', $response->toArray(false)['code']);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user'));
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

    /** @param array<string, mixed> $body */
    private function send(string $path, array $body): ResponseInterface
    {
        return $this->client->request('POST', '/api/admin' . $path, [
            'headers' => ['Origin' => 'http://localhost'], 'json' => $body,
        ]);
    }

    private function token(string $id): string
    {
        $link = self::getContainer()->get(Invitations::class)->latestFor($id);
        self::assertNotNull($link);
        $mail = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)
            ->findOneBy(['occasion' => 'account-invitation', 'recordId' => $link->id]);
        self::assertInstanceOf(MailIntent::class, $mail);
        $fields = $mail->payload()['request']['fields'] ?? [];
        self::assertIsArray($fields);
        $sealed = $fields['link'] ?? null;
        self::assertIsString($sealed);
        $url = self::getContainer()->get(FieldSealer::class)->open($sealed);
        self::assertStringNotContainsString('example.org', $url);
        self::assertStringEndsWith('/en/account/invitation', (string) parse_url($url, PHP_URL_PATH));
        $query = parse_url($url, PHP_URL_QUERY);
        self::assertIsString($query);
        parse_str($query, $params);
        $token = $params['token'] ?? null;
        self::assertIsString($token);

        return $token;
    }

    private function account(string $address): User
    {
        return self::getContainer()->get(Users::class)->byEmail(EmailAddress::fromString($address))
            ?? throw new \LogicException('The customer is missing.');
    }
}
