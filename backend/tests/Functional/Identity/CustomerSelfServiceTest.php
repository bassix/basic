<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\LeakedPasswordStub;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class CustomerSelfServiceTest extends ApiTestCase
{
    use StaffAccounts;

    private const string EMAIL = 'customer@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        LeakedPasswordStub::reset();
    }

    #[\Override]
    protected function tearDown(): void
    {
        LeakedPasswordStub::reset();
        parent::tearDown();
    }

    /** #3014: the admin speaks all seven languages also where the website offers one. A customer chooses among those of the website. */
    public function testOnlyStaffChooseALanguageTheWebsiteDoesNotOffer(): void
    {
        self::getContainer()->set(SiteLanguages::class, new SiteLanguages(['en']));

        foreach (['staff@example.org' => [[Profile::Editorial], 200], 'both@example.org' => [[Profile::Editorial, Profile::Customer], 200], self::EMAIL => [[Profile::Customer], 422]] as $email => [$profiles, $status]) {
            $id = self::staff($email, profiles: $profiles);
            self::signInAs($this->client, $id);
            $change = fn (array $body): ResponseInterface => $this->client->request('PATCH', '/api/me', ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
            $answer = $change(['locale' => 'pl', 'localeChosen' => true]);
            self::assertSame($status, $answer->getStatusCode(), $email);

            if (422 === $status) {
                self::assertSame([['field' => 'locale', 'code' => 'invalid']], array_map(static fn (array $one): array => ['field' => $one['field'], 'code' => $one['code']], $answer->toArray(false)['violations']));
                // A language the website has given up since stays until the person chooses another one.
                self::db()->update('app_user', ['locale' => 'pl'], ['id' => $id]);
                self::getContainer()->get('doctrine')->getManager()->clear();
                self::assertSame([200, 'pl'], [($kept = $change(['displayName' => 'Carla', 'locale' => 'pl']))->getStatusCode(), $kept->toArray()['locale']]);
                self::assertSame([200, 'en'], [($chosen = $change(['locale' => 'en', 'localeChosen' => true]))->getStatusCode(), $chosen->toArray()['locale']]);
            }
        }
    }

    public function testCustomerDetailsUseTheExistingAllowlistAndRefuseAnOutdatedVersion(): void
    {
        $id = self::staff(self::EMAIL, profiles: [Profile::Customer]);
        self::signInAs($this->client, $id);
        $me = $this->client->request('GET', '/api/me')->toArray();
        self::assertSame(['ROLE_CUSTOMER'], $me['profiles']);
        self::assertSame($id, $me['id']);
        self::assertNotContains('admin.access', $me['permissions']);
        $updated = $this->client->request('PATCH', '/api/me', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['displayName' => '  Customer Name  ', 'locale' => 'pl', 'localeChosen' => true, 'version' => $me['version']],
        ])->toArray();
        self::assertSame(['Customer Name', 'pl', true], [$updated['displayName'], $updated['locale'], $updated['localeChosen']]);
        self::assertNotSame($me['version'], $updated['version']);
        $conflict = $this->client->request('PATCH', '/api/me', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['displayName' => 'Stale', 'version' => $me['version']],
        ]);
        self::assertSame([409, 'version_conflict'], [$conflict->getStatusCode(), $conflict->toArray(false)['code']]);
        self::assertSame($updated, $this->client->request('GET', '/api/me')->toArray());
        $profiles = $this->client->request('PATCH', '/api/me', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['profiles' => ['ROLE_ADMIN']],
        ]);
        self::assertSame([422, 'invalid_request'], [$profiles->getStatusCode(), $profiles->toArray(false)['code']]);
        self::assertSame(403, $this->client->request('GET', '/api/admin/users')->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT security_version FROM app_user WHERE id = ?', [$id]));
    }

    public function testPublicRememberedDeviceRestoresAndNeedsAFreshPasswordBeforeRevocation(): void
    {
        $id = self::staff(self::EMAIL, profiles: [Profile::Customer]);
        self::assertSame(200, $this->login('account-login', true)->getStatusCode());
        $cookie = $this->client->getKernelBrowser()->getCookieJar()->get('__Host-bx_remember');
        self::assertNotNull($cookie);
        self::assertTrue($cookie->isSecure());
        self::assertTrue($cookie->isHttpOnly());
        self::assertSame('strict', $cookie->getSameSite());
        $devices = $this->client->request('GET', '/api/me/devices')->toArray()['items'];
        self::assertCount(1, $devices);
        self::assertTrue($devices[0]['current']);
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $jar->clear();
        $jar->set($cookie);
        self::assertSame($id, $this->client->request('GET', '/api/me')->toArray()['id']);
        $blocked = $this->post('/api/me/devices/end-others', []);
        self::assertSame([403, 'password_confirmation_required'], [$blocked->getStatusCode(), $blocked->toArray(false)['code']]);
        self::assertSame(204, $this->post('/api/login/confirm', ['password' => self::PASSWORD])->getStatusCode());
        self::assertSame(204, $this->post('/api/me/devices/end-others', [])->getStatusCode());
        self::assertSame(200, $this->client->request('GET', '/api/me')->getStatusCode());
        self::assertSame(403, $this->client->request('GET', '/api/admin/users')->getStatusCode());
        self::assertSame(204, $this->post('/api/logout', [])->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'));
        $jar->set($cookie);
        self::assertSame(401, $this->client->request('GET', '/api/me')->getStatusCode());
    }

    public function testCustomerPasswordChangeKeepsThisSessionAndEndsOtherDevices(): void
    {
        $id = self::staff(self::EMAIL, profiles: [Profile::Customer]);
        self::assertSame(200, $this->login('account-login', true)->getStatusCode());
        $cookie = $this->client->getKernelBrowser()->getCookieJar()->get('__Host-bx_remember');
        self::assertNotNull($cookie);
        $browser = new \Symfony\Bundle\FrameworkBundle\KernelBrowser(self::$kernel ?? throw new \LogicException());
        $other = new Client($browser, ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $other->disableReboot();
        $form = self::getContainer()->get(FormTokens::class)->issue(FormTokens::ACCOUNT_LOGIN);
        self::assertSame(200, $other->request('POST', '/api/login', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['email' => self::EMAIL, 'password' => self::PASSWORD, 'hp' => ''] + get_object_vars($form),
        ])->getStatusCode());
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $jar->clear();
        $jar->set($cookie);
        self::assertSame(200, $this->client->request('GET', '/api/me')->getStatusCode());
        self::assertSame(204, $this->post('/api/me/change-password', [
            'currentPassword' => self::PASSWORD,
            'newPassword'     => 'a different safe password',
        ])->getStatusCode());
        self::assertSame($id, $this->client->request('GET', '/api/me')->toArray()['id']);
        self::assertSame(401, $other->request('GET', '/api/me')->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'));
        self::assertSame('password-changed', self::db()->fetchOne('SELECT occasion FROM mail_intent'));
    }

    /** @return iterable<string, array{string, non-empty-list<Profile>, bool}> */
    public static function entries(): iterable
    {
        yield 'recorded public mixed' => ['account-login', [Profile::Admin, Profile::Customer], true];

        yield 'recorded admin mixed' => ['login', [Profile::Admin, Profile::Customer], true];

        yield 'legacy customer' => ['account-login', [Profile::Customer], false];

        yield 'legacy staff' => ['login', [Profile::Contact], false];
    }

    /** @param non-empty-list<Profile> $profiles */
    #[DataProvider('entries')]
    public function testAllCurrentPasswordActionsShareTheSessionEntryBudget(string $entry, array $profiles, bool $recorded): void
    {
        $id = self::staff(self::EMAIL, profiles: $profiles);

        if ($recorded) {
            self::assertSame(200, $this->login($entry)->getStatusCode());
        } else {
            self::signInAs($this->client, $id);
        }
        self::db()->executeStatement('DELETE FROM rate_limit_states');

        for ($attempt = 0; $attempt < 5; ++$attempt) {
            $response = match ($attempt % 3) {
                0 => $this->post('/api/me/email', ['newEmail' => 'new@example.org', 'password' => 'wrong password']),
                1 => $this->post('/api/me/change-password', [
                    'currentPassword' => 'wrong password',
                    'newPassword'     => 'a different safe password',
                ]),
                2 => $this->post('/api/login/confirm', ['password' => 'wrong password']),
            };
            self::assertSame(422, $response->getStatusCode());
        }
        $limited = $this->post('/api/me/email', ['newEmail' => 'new@example.org', 'password' => self::PASSWORD]);
        self::assertSame([429, 'rate_limited'], [$limited->getStatusCode(), $limited->toArray(false)['code']]);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        $namespace = 'account-login' === $entry ? 'account_login' : 'login';
        $account = self::getContainer()->get(ClientKey::class)->emailKey(self::EMAIL);
        self::assertSame(1, (int) self::db()->fetchOne(
            'SELECT COUNT(*) FROM rate_limit_states WHERE id = ?',
            [sha1($namespace . '_account-' . $account)],
        ));

        if (\in_array(Profile::Admin, $profiles, true)) {
            self::assertSame(200, $this->login('account-login' === $entry ? 'login' : 'account-login')->getStatusCode());
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }

    private function login(string $entry, bool $remember = false): ResponseInterface
    {
        $form = self::getContainer()->get(FormTokens::class)->issue($entry);

        return $this->post('/api/login', [
            'email'    => self::EMAIL,
            'password' => self::PASSWORD,
            'remember' => $remember,
            'hp'       => '',
        ] + get_object_vars($form));
    }

    /** @param array<string, mixed> $body */
    private function post(string $path, array $body): ResponseInterface
    {
        return $this->client->request('POST', $path, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
    }
}
