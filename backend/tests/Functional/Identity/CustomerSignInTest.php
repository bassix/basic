<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Presentation\Security\DeviceSession;
use App\Core\Identity\Presentation\Security\SessionEntry;
use App\Core\Identity\Presentation\Security\StaffRememberMe;
use App\Core\Shared\Application\ModuleStates;
use App\Tests\Support\InvitedAccounts;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\BrowserKit\Cookie;
use Symfony\Component\HttpFoundation\Session\Flash\FlashBagInterface;
use Symfony\Component\HttpFoundation\Session\SessionInterface;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class CustomerSignInTest extends ApiTestCase
{
    use StaffAccounts;
    use InvitedAccounts;

    private const int STALE_SESSION_UPDATED_AT = 1;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{'login'|'account-login', 'login'|'account-login', bool}> */
    public static function signInOrders(): iterable
    {
        foreach ([false, true] as $remember) {
            $label = $remember ? ' remembered' : ' session only';

            yield 'staff then customer' . $label => ['login', 'account-login', $remember];

            yield 'customer then staff' . $label => ['account-login', 'login', $remember];
        }
    }

    /**
     * @param 'login'|'account-login' $first
     * @param 'login'|'account-login' $second
     */
    #[DataProvider('signInOrders')]
    public function testOneBrowserReplacesItsIdentityWithoutCarryingPrivileges(string $first, string $second, bool $remember): void
    {
        $client = $this->client();
        $staff = self::staff('staff@example.org');
        $customer = self::staff('customer@example.org', profiles: [Profile::Customer]);
        $addresses = ['login' => 'staff@example.org', 'account-login' => 'customer@example.org'];
        $ids = ['login' => $staff, 'account-login' => $customer];
        $firstResponse = $this->login($client, $first, $addresses[$first], override: ['remember' => $remember]);
        self::assertSame($ids[$first], $firstResponse->toArray()['id']);
        $jar = $client->getKernelBrowser()->getCookieJar();
        $oldCookie = $jar->get(LoginTest::COOKIE);
        self::assertInstanceOf(Cookie::class, $oldCookie);
        $oldRemember = $jar->get(StaffRememberMe::COOKIE);
        $this->seedIdentityState($client);

        $secondResponse = $this->login($client, $second, $addresses[$second], override: ['remember' => $remember]);

        self::assertSame($ids[$second], $secondResponse->toArray()['id']);
        $this->assertFreshIdentityState($client, $ids[$second], 'login' === $second ? 'admin' : 'account');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$ids[$first]]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$ids[$second]]));
        self::assertSame($ids[$second], $client->request('GET', '/api/me')->toArray()['id']);
        $permissions = $client->request('GET', '/api/me')->toArray()['permissions'];
        self::assertIsArray($permissions);
        $adminStatus = $client->request('GET', '/api/admin/users')->getStatusCode();
        self::assertSame('login' === $second ? 200 : 403, $adminStatus);

        if ('account-login' === $second) {
            self::assertNotContains('admin.access', $permissions);
            self::assertSame(['ROLE_CUSTOMER'], $secondResponse->toArray()['profiles']);
        } else {
            self::assertContains('account.access', $permissions);
            self::assertSame(['ROLE_ADMIN'], $secondResponse->toArray()['profiles']);
        }
        $newCookie = $jar->get(LoginTest::COOKIE);
        self::assertInstanceOf(Cookie::class, $newCookie);
        self::assertNotSame($oldCookie->getValue(), $newCookie->getValue());
        $oldRows = self::db()->fetchOne('SELECT COUNT(*) FROM app_session WHERE sess_id = ?', [$oldCookie->getValue()]);
        self::assertSame(0, (int) $oldRows);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
        $sessionCookies = array_values(array_filter(
            $secondResponse->getHeaders()['set-cookie'],
            static fn (string $header): bool => str_starts_with($header, LoginTest::COOKIE . '='),
        ));
        self::assertCount(1, $sessionCookies);
        self::assertStringContainsString('; secure; httponly; samesite=strict', $sessionCookies[0]);
        $jar->clear();
        $jar->set($oldCookie);
        self::assertSame(401, $client->request('GET', '/api/me')->getStatusCode());

        if ($remember) {
            self::assertInstanceOf(Cookie::class, $oldRemember);
            $jar->clear();
            $jar->set($oldRemember);
            self::assertSame(401, $client->request('GET', '/api/me')->getStatusCode());
        }
    }

    public function testDirectoryReadKeepsTheOriginalCustomerSignIn(): void
    {
        $client = $this->client();
        $id = self::staff('legacy@example.org', profiles: [Profile::Customer]);
        self::assertSame($id, $this->login($client, 'account-login', 'legacy@example.org')->toArray()['id']);
        self::staff('operator@example.org');
        self::assertSame(200, $this->login($client, 'login', 'operator@example.org')->getStatusCode());
        $list = $client->request('GET', '/api/admin/customer-records?q=legacy')->toArray();
        self::assertSame([['legacy', $id]], array_map(static fn (array $row): array => [$row['owner'], $row['id']], $list['items']));
        self::assertSame($id, $this->login($client, 'account-login', 'legacy@example.org')->toArray()['id']);
    }

    public function testCustomerInvitationAndPasswordSetupLeaveTheStaffIdentityUntilExplicitSignOut(): void
    {
        $client = $this->client();
        $staff = self::staff('staff@example.org');
        [$customer, $link] = self::invite('invited@example.org', [Profile::Customer]);
        self::assertSame($staff, $this->login($client, 'login', 'staff@example.org')->toArray()['id']);
        $this->seedIdentityState($client);
        $check = $client->request('POST', '/api/invitations/check', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['token' => $link],
        ]);
        self::assertSame(204, $check->getStatusCode());
        $accept = $client->request('POST', '/api/invitations/accept', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['token' => $link, 'password' => self::PASSWORD, 'hp' => '']
                + self::forge(self::now(), self::now(), 'invite'),
        ]);
        self::assertSame(204, $accept->getStatusCode());
        self::assertSame($staff, $client->request('GET', '/api/me')->toArray()['id']);
        $session = $client->getKernelBrowser()->getSession();
        self::assertInstanceOf(SessionInterface::class, $session);
        self::assertSame('previous identity', $session->get('project.identity-state'));
        $oldCookie = $client->getKernelBrowser()->getCookieJar()->get(LoginTest::COOKIE);
        self::assertInstanceOf(Cookie::class, $oldCookie);
        $session->save();
        $logout = $client->request('POST', '/api/logout', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => new \stdClass(),
        ]);
        self::assertSame(204, $logout->getStatusCode());
        self::assertSame(['authenticated' => false], $client->request('GET', '/api/session')->toArray());
        self::assertSame($customer, $this->login($client, 'account-login', 'invited@example.org')->toArray()['id']);
        $this->assertFreshIdentityState($client, $customer, 'account');
        self::assertSame(403, $client->request('GET', '/api/admin/users')->getStatusCode());
        $jar = $client->getKernelBrowser()->getCookieJar();
        $jar->clear();
        $jar->set($oldCookie);
        self::assertSame(401, $client->request('GET', '/api/me')->getStatusCode());
    }

    /** @return iterable<string, array{string, non-empty-list<Profile>, string, bool, int}> */
    public static function entries(): iterable
    {
        foreach (['login', 'account-login'] as $entry) {
            foreach (['unknown', 'wrong', 'pending', 'deactivated', 'trash'] as $state) {
                yield $entry . ' ' . $state => [$entry, [Profile::Admin, Profile::Customer], $state, false, 401];
            }

            yield $entry . ' mixed' => [$entry, [Profile::Admin, Profile::Customer], 'active', false, 200];

            yield $entry . ' customer' => [$entry, [Profile::Customer], 'active', false, 'login' === $entry ? 401 : 200];

            foreach ([Profile::Admin, Profile::Editorial, Profile::Contact] as $staff) {
                yield $entry . ' ' . $staff->name => [$entry, [$staff], 'active', false, 'login' === $entry ? 200 : 401];
            }
        }

        yield 'website opts into remember' => ['account-login', [Profile::Customer], 'active', true, 200];
    }

    /** @param non-empty-list<Profile> $profiles */
    #[DataProvider('entries')]
    public function testEntryRightsAndAccountStates(string $entry, array $profiles, string $state, bool $remember, int $expected): void
    {
        $client = $this->client();
        $hasher = new SpyPasswordHasher();
        self::getContainer()->set(PasswordHasher::class, $hasher);
        $id = 'unknown' === $state ? null : self::staff(
            'account@example.org',
            \in_array(
                $state,
                [
                    'pending',
                    'deactivated',
                    'trash',
                ],
                true
            ) ? $state : 'active',
            $profiles
        );
        $response = $this->login($client, $entry, 'account@example.org', 'wrong' === $state ? 'incorrect password' : self::PASSWORD, ['remember' => $remember]);

        self::assertSame($expected, $response->getStatusCode());
        self::assertCount(1, $hasher->verified, 'Every credential case costs one password verification.');

        if (200 === $expected) {
            self::assertSame($id, $response->toArray()['id']);
            self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
            self::assertSame($id, $client->request('GET', '/api/me')->toArray()['id']);
            self::assertTrue($client->request('GET', '/api/session')->toArray()['authenticated']);
            self::assertSame(
                $remember ? 1 : 0,
                (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE validator_hash IS NOT NULL'),
            );
            self::assertSame(
                204,
                $client->request(
                    'POST',
                    '/api/logout',
                    [
                        'headers' => [
                            'Origin'       => 'http://localhost',
                            'Content-Type' => 'application/json',
                        ],
                        'body' => '{}',
                    ]
                )->getStatusCode()
            );
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
        } else {
            self::assertSame(
                [
                    'type'   => 'about:blank',
                    'title'  => 'Unauthorized',
                    'status' => 401,
                    'detail' => 'The sign-in was refused.',
                    'code'   => 'invalid_credentials',
                ],
                $response->toArray(false)
            );
            self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false));
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'));
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user WHERE last_login_at IS NOT NULL'));
        }
    }

    public function testPlatformAccountAccessWithoutCustomers(): void
    {
        $client = $this->client();
        self::getContainer()->get(ModuleStates::class)->save('customers', false);
        self::assertSame(401, $client->request('GET', '/api/me')->getStatusCode());

        foreach ([Profile::Contact, Profile::Customer] as $profile) {
            $address = strtolower($profile->name) . '@example.org';
            $id = self::staff($address, profiles: [$profile]);
            self::assertSame(200, $this->login($client, Profile::Customer === $profile ? 'account-login' : 'login', $address)->getStatusCode());
            $me = $client->request('GET', '/api/me')->toArray();
            self::assertSame($id, $me['id']);
            self::assertContains('me.update', $me['permissions']);
            self::assertSame(Profile::Customer === $profile, in_array('account.close', $me['permissions'], true));
            self::assertSame(200, $client->request('GET', '/api/account/export')->getStatusCode());
            $client->getKernelBrowser()->getCookieJar()->clear();
        }
        self::assertSame(401, $client->request('GET', '/api/account')->getStatusCode());
        self::assertSame(403, $client->request('POST', '/api/account/_probe')->getStatusCode());
        self::assertSame(401, $client->request('POST', '/api/account/_probe', [
            'headers' => ['Origin' => 'http://localhost'], 'json' => [],
        ])->getStatusCode());
        self::assertSame(404, $client->request('POST', '/api/account/comments')->getStatusCode());
    }

    public function testTheAccountPathsUseTheSameFirewallSessionAndOriginRule(): void
    {
        $client = $this->client();
        self::staff('account@example.org', profiles: [Profile::Customer]);
        self::assertSame(200, $this->login($client, 'account-login', 'account@example.org')->getStatusCode());

        foreach (['/api/account', '/api/account/_probe'] as $path) {
            $response = $client->request('POST', $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => '{}']);
            self::assertSame(['mutated' => true], $response->toArray());
        }
    }

    /** @return iterable<string, array{non-empty-list<Profile>, string, bool}> */
    public static function sessionProfiles(): iterable
    {
        yield 'customer' => [[Profile::Customer], 'account-login', true];

        yield 'staff' => [[Profile::Contact], 'login', true];

        yield 'mixed' => [[Profile::Customer, Profile::Admin], 'login', true];
    }

    /** @param non-empty-list<Profile> $profiles */
    #[DataProvider('sessionProfiles')]
    public function testSessionVisibilityFollowsEffectiveActionsWithoutEndingTheSession(
        array $profiles,
        string $entry,
        bool $visibleWhileOff,
    ): void {
        $client = $this->client();
        self::staff('account@example.org', profiles: $profiles);
        self::assertSame(200, $this->login($client, $entry, 'account@example.org')->getStatusCode());
        self::assertTrue($client->request('GET', '/api/session')->toArray()['authenticated']);
        $session = $client->getKernelBrowser()->getSession();
        self::assertInstanceOf(SessionInterface::class, $session);
        $authentication = $session->get('_security_staff');
        self::assertIsString($authentication);
        // Force a metadata update on the next request without waiting for the wall clock to tick.
        $_SESSION['_sf2_meta']['u'] = self::STALE_SESSION_UPDATED_AT;
        $session->save();
        $sessionIds = self::db()->fetchFirstColumn('SELECT sess_id FROM app_session');
        self::assertCount(1, $sessionIds);

        foreach ([[false, $visibleWhileOff], [true, true]] as [$active, $visible]) {
            self::getContainer()->get(ModuleStates::class)->save('customers', $active);
            self::assertSame($visible, $client->request('GET', '/api/session')->toArray()['authenticated']);
            self::assertSame($sessionIds, self::db()->fetchFirstColumn('SELECT sess_id FROM app_session'));
            $session = $client->getKernelBrowser()->getSession();
            self::assertInstanceOf(SessionInterface::class, $session);
            self::assertSame($authentication, $session->get('_security_staff'));
            $session->save();
        }
    }

    public function testTokensAreIssuedForTheWebsiteAndExpireAfterTwoHours(): void
    {
        $client = $this->client();
        self::staff('account@example.org', profiles: [Profile::Customer]);
        $token = $client->request('GET', '/api/forms/token?form=account-login')->toArray();
        self::assertSame(200, $this->login($client, 'account-login', 'account@example.org', override: $token)->getStatusCode());
        $expired = self::forge(self::now() - 7201, self::now() - 7201, 'account-login');
        self::assertSame('token_expired', $this->login($client, 'account-login', 'account@example.org', override: $expired)->toArray(false)['code']);
    }

    public function testMissingEntryRightsSpendTheFailureBudgetAndRememberRequiresABoolean(): void
    {
        $client = $this->client();
        self::staff('customer@example.org', profiles: [Profile::Customer]);
        self::staff('staff@example.org', profiles: [Profile::Contact]);

        foreach (['login' => 'customer@example.org', 'account-login' => 'staff@example.org'] as $entry => $email) {
            for ($i = 0; $i < 5; ++$i) {
                self::assertSame(401, $this->login($client, $entry, $email)->getStatusCode());
            }
            self::assertSame(429, $this->login($client, $entry, $email)->getStatusCode());
        }
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
        $response = $this->login($client, 'account-login', 'customer@example.org', override: ['remember' => ['unrecognized']]);
        self::assertSame(401, $response->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE validator_hash IS NOT NULL'));

        foreach ($response->getHeaders(false)['set-cookie'] ?? [] as $cookie) {
            self::assertStringNotContainsString('__Host-bx_remember=', $cookie);
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }

    private function seedIdentityState(Client $client): void
    {
        $session = $client->getKernelBrowser()->getSession();
        self::assertInstanceOf(SessionInterface::class, $session);
        $session->set('project.identity-state', 'previous identity');
        $session->set('_csrf/identity-switch', 'previous csrf token');
        $flashes = $session->getBag('flashes');
        self::assertInstanceOf(FlashBagInterface::class, $flashes);
        $flashes->add('notice', 'previous identity notice');
        $session->save();
    }

    private function assertFreshIdentityState(Client $client, string $owner, string $entry): void
    {
        $session = $client->getKernelBrowser()->getSession();
        self::assertInstanceOf(SessionInterface::class, $session);
        self::assertFalse($session->has('project.identity-state'));
        self::assertFalse($session->has('_csrf/identity-switch'));
        $flashes = $session->getBag('flashes');
        self::assertInstanceOf(FlashBagInterface::class, $flashes);
        self::assertSame([], $flashes->peekAll());
        self::assertSame($owner, $session->get(DeviceSession::OWNER));
        self::assertSame($entry, $session->get(SessionEntry::KEY));
        $session->save();
    }

    private function client(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        return $client;
    }

    /** @param array<string, mixed> $override */
    private function login(Client $client, string $entry, string $email, string $password = self::PASSWORD, array $override = []): ResponseInterface
    {
        return $client->request(
            'POST',
            '/api/login',
            [
                'headers' => [
                    'Origin'       => 'http://localhost',
                    'Content-Type' => 'application/json',
                ],
                'json' => $override + [
                    'email'    => $email,
                    'password' => $password,
                    'hp'       => '',
                ] + self::forge(
                    self::now(),
                    self::now(),
                    $entry
                ),
            ]
        );
    }
}
