<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Infrastructure\SystemClock;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\IssuedCookie;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\ParameterType;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\BrowserKit\Cookie;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Security\Http\RememberMe\RememberMeDetails;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * "Stay signed in", the step-up and the devices of the customer area, and staff ending a customer's sessions (#2509;
 * plan 31, R-31-20, R-31-21, the step-up rows of sections 6.1 and 6.3). The negative cases of the issue: one area's
 * remember cookie sent to the other, a replay after rotation with both areas signed in, and ending a device without a
 * fresh password.
 */
#[Group('critical')]
final class CustomerDevicesTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    private const string SESSION = '__Host-bx_customer';

    private const string REMEMBER = '__Host-bx_customer_remember';

    private const string STAFF_SESSION = '__Host-bx_session';

    private const string STAFF_REMEMBER = '__Host-bx_remember';

    private const string DEVICES = '/api/customer/devices';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'User-Agent' => 'Mozilla/5.0 (Macintosh) Chrome/123.4']]);
        $this->client->disableReboot();
        // The remembered token is compared with the wall clock by the framework.
        self::getContainer()->set(Clock::class, new SystemClock());
        // The hasher of production takes 64 MiB and four passes per password, and this class hashes and compares about a
        // hundred times: on a busy machine that was minutes. What Argon2id does is PasswordHasherTest's subject.
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
    }

    /** @return iterable<string, array{string, bool}> */
    public static function restoredCookies(): iterable
    {
        yield 'staff session' => [self::STAFF_SESSION, false];

        yield 'staff remembered' => [self::STAFF_REMEMBER, false];

        yield 'customer session' => [self::SESSION, true];

        yield 'customer remembered' => [self::REMEMBER, true];
    }

    #[DataProvider('restoredCookies')]
    public function testRestoreCannotReviveAnEndedDevice(string $cookie, bool $customer): void
    {
        $email = 'restore@example.org';

        if ($customer) {
            self::customerWith($email);
        } else {
            self::staff($email);
        }
        $signIn = function () use ($customer, $email): void {
            if ($customer) {
                self::assertSame(200, self::customerSignIn($this->client, $email, override: ['remember' => true])->getStatusCode());
            } else {
                $this->staffSignIn($email);
            }
        };
        $signIn();
        $devices = $customer ? self::DEVICES : '/api/me/devices';
        $id = $this->client->request('GET', $devices)->toArray()['items'][0]['id'];
        $value = $this->jarCookie($cookie)->getValue();
        $db = self::db();
        $db->createSavepoint('backup');
        self::assertSame(204, $this->post($devices . '/' . $id . '/end')->getStatusCode());
        $this->only($cookie, $value);
        self::assertSame(401, $this->client->request('GET', $devices)->getStatusCode());

        // Restore the database snapshot under the same application secrets.
        $db->rollbackSavepoint('backup');

        // Apply the statements from bin/restore.sh inside the test transaction. The shell tests check their order.
        foreach (['app_session', 'customer_session', 'remember_device'] as $store) {
            $removed = $db->executeStatement('DELETE FROM ' . $store);

            if ('remember_device' === $store || ($customer ? 'customer_session' : 'app_session') === $store) {
                self::assertGreaterThan(0, $removed, $store);
            }
        }

        $this->only($cookie, $value);
        self::assertSame(401, $this->client->request('GET', $devices)->getStatusCode(), 'Recovery must not revive the ended device.');
        $signIn();
        self::assertSame(200, $this->client->request('GET', $devices)->getStatusCode());
    }

    public function testStaySignedInIssuesTheCustomerCookieAndARememberedSessionNeedsTheStepUp(): void
    {
        $ids = self::customerWith('carla@example.org');
        self::assertIsString($ids['account']);
        $signedIn = self::customerSignIn($this->client, 'carla@example.org', override: ['remember' => true]);
        self::assertSame(200, $signedIn->getStatusCode());
        $cookie = $this->jarCookie(self::REMEMBER);
        self::assertSame([true, true, 'strict', '/'], [$cookie->isSecure(), $cookie->isHttpOnly(), $cookie->getSameSite(), $cookie->getPath()]);
        self::assertNull($this->client->getKernelBrowser()->getCookieJar()->get(self::STAFF_REMEMBER, '/', 'localhost'), 'The staff cookie is not set by the customer area.');

        $row = self::db()->fetchAssociative('SELECT user_id, entry, series, validator_hash, security_version FROM remember_device');
        self::assertIsArray($row);
        self::assertSame([$ids['account'], 'account', 1], [$row['user_id'], $row['entry'], (int) $row['security_version']]);
        self::assertNotNull($row['series']);
        self::assertStringNotContainsString((string) $row['validator_hash'], $cookie->getValue(), 'The cookie validator is stored only as a hash.');

        $listed = $this->client->request('GET', self::DEVICES)->toArray();
        self::assertSame([1, 1, 1], [$listed['total'], $listed['page'], $listed['pages']]);
        self::assertSame(['id', 'label', 'createdAt', 'lastUsedAt', 'rememberedUntil', 'current'], array_keys($listed['items'][0]));
        self::assertSame(['Chrome · macOS', true], [$listed['items'][0]['label'], $listed['items'][0]['current']]);
        self::assertSame(IssuedCookie::expires($signedIn, self::REMEMBER), strtotime($listed['items'][0]['rememberedUntil']));

        // The session is gone, the remember cookie restores one. It is not a fresh sign-in.
        $this->drop(self::SESSION);
        self::assertSame(200, $this->client->request('GET', self::DEVICES)->getStatusCode());
        self::assertSame('{"authenticated":true,"displayName":"Carla Customer"}', $this->client->request('GET', '/api/customer/session')->getContent());

        $refused = $this->post(self::DEVICES . '/end-others');
        self::assertSame(403, $refused->getStatusCode());
        self::assertSame('password_confirmation_required', $refused->toArray(false)['code']);
        self::assertSame(1, $this->devicesOf($ids['account']));

        $wrong = $this->post('/api/customer/login/confirm', ['password' => 'not the password of carla']);
        self::assertSame(422, $wrong->getStatusCode());
        self::assertSame([['field' => 'password', 'code' => 'invalid']], $wrong->toArray(false)['violations']);
        self::assertSame(403, $this->post(self::DEVICES . '/end-others')->getStatusCode(), 'A wrong password confirms nothing.');

        $extra = $this->post('/api/customer/login/confirm', ['password' => self::CUSTOMER_PASSWORD, 'remember' => true]);
        self::assertSame(422, $extra->getStatusCode());
        self::assertSame('invalid_request', $extra->toArray(false)['code']);

        $before = $this->jarCookie(self::SESSION)->getValue();
        self::assertSame(204, $this->post('/api/customer/login/confirm', ['password' => self::CUSTOMER_PASSWORD])->getStatusCode());
        self::assertNotSame($before, $this->jarCookie(self::SESSION)->getValue(), 'The confirmed session gets a new id.');
        self::assertSame(204, $this->post(self::DEVICES . '/end-others')->getStatusCode());
        self::assertSame(200, $this->client->request('GET', self::DEVICES)->getStatusCode());
    }

    public function testDevicesAreListedAndEndedForTheSignedInAccountAndItsEntryOnly(): void
    {
        $own = self::customerWith('dora@example.org');
        $other = self::customerWith('erik@example.org');
        self::assertSame(200, self::customerSignIn($this->client, 'dora@example.org')->getStatusCode());
        self::assertNull($this->client->getKernelBrowser()->getCookieJar()->get(self::REMEMBER, '/', 'localhost'), 'No remember cookie without "stay signed in".');

        $first = $this->client->request('GET', self::DEVICES)->toArray();
        self::assertSame(1, $first['total']);
        self::assertNull($first['items'][0]['rememberedUntil']);
        $current = $first['items'][0]['id'];

        $foreign = $this->device((string) $other['account']);
        $second = $this->device((string) $own['account']);
        // The same id under the staff entry, as a customer account of today would have it: never this area's row.
        $staffEntry = $this->device((string) $own['account'], 'admin');
        $stale = $this->device((string) $own['account'], 'account', 7);

        $listed = $this->client->request('GET', self::DEVICES . '?page=9')->toArray();
        self::assertSame([2, 1], [$listed['total'], $listed['page']], 'Only live devices of this account, this entry and its security version; the page is clamped.');
        self::assertSame([$current, $second], array_column($listed['items'], 'id'), 'This device first.');

        foreach ([$foreign, $staffEntry, Uuid::v7()->toRfc4122()] as $id) {
            self::assertSame(404, $this->post(self::DEVICES . '/' . $id . '/end')->getStatusCode());
        }
        self::assertSame(404, $this->post(self::DEVICES . '/not-an-id/end')->getStatusCode());
        self::assertSame(5, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'), 'A refused ending removes nothing.');

        self::assertSame(204, $this->post(self::DEVICES . '/end-others')->getStatusCode());
        self::assertSame([$current, $foreign, $staffEntry], $this->deviceIds(), 'The others of this account and entry are gone, also the stale one; nothing else.');
        self::assertFalse(\in_array($stale, $this->deviceIds(), true));
        self::assertSame(200, $this->client->request('GET', self::DEVICES)->getStatusCode());

        $ended = $this->post(self::DEVICES . '/' . $current . '/end');
        self::assertSame(204, $ended->getStatusCode());
        self::assertStringNotContainsString(self::REMEMBER, implode("\n", $ended->getHeaders()['set-cookie'] ?? []), 'A browser without the remember cookie is sent none.');
        self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/customer/session')->getContent());
        self::assertSame(401, $this->client->request('GET', self::DEVICES)->getStatusCode());
    }

    /** Which ending a request asks for, the operation says: another spelling of the path is the same ending. */
    public function testTheEndingIsReadFromTheOperationInAnotherSpellingOfThePath(): void
    {
        $own = self::customerWith('dora@example.org');
        self::customerSignIn($this->client, 'dora@example.org');
        $current = $this->client->request('GET', self::DEVICES)->toArray()['items'][0]['id'];
        $second = $this->device((string) $own['account']);
        $third = $this->device((string) $own['account']);
        $spelled = function (string $path): int {
            $server = ['HTTP_ORIGIN' => self::SITE, 'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'];
            $cookies = $this->client->getKernelBrowser()->getCookieJar()->allValues('https://localhost/');
            $request = Request::create('https://localhost' . $path, 'POST', cookies: $cookies, server: $server, content: '{}');
            self::assertSame($path, $request->getPathInfo(), 'The path reaches the kernel as it is written here.');

            return $this->client->getKernelBrowser()->getKernel()->handle($request)->getStatusCode();
        };

        self::assertSame(204, $spelled(self::DEVICES . '/' . $second . '/%65nd'));
        self::assertSame([$current, $third], $this->deviceIds(), 'One device ended, the one that was named.');
        self::assertSame(204, $spelled(self::DEVICES . '/end-%6Fthers'));
        self::assertSame([$current], $this->deviceIds(), 'The others ended, this one stays.');
        self::assertSame(200, $this->client->request('GET', self::DEVICES)->getStatusCode());
    }

    public function testADeviceEndedElsewhereEndsItsSessionAtTheNextRequest(): void
    {
        $ids = self::customerWith('carla@example.org');
        self::customerSignIn($this->client, 'carla@example.org');
        $session = $this->jarCookie(self::SESSION)->getValue();
        self::db()->executeStatement('DELETE FROM remember_device WHERE user_id = ?', [$ids['account']]);

        self::assertSame(401, $this->client->request('GET', self::DEVICES)->getStatusCode());
        self::assertNull(self::sessionRow('customer_session', $session), 'The session of the ended device is destroyed.');

        self::customerSignIn($this->client, 'carla@example.org');
        self::db()->executeStatement('DELETE FROM remember_device WHERE user_id = ?', [$ids['account']]);
        $state = $this->client->request('GET', '/api/customer/session');
        self::assertSame([200, '{"authenticated":false}'], [$state->getStatusCode(), $state->getContent()], 'The open row answers as for a visitor.');
    }

    public function testOneAreasRememberCookieIsNothingInTheOtherArea(): void
    {
        self::customerWith('carla@example.org');
        self::staff('staff@example.org');
        self::customerSignIn($this->client, 'carla@example.org', override: ['remember' => true]);
        $this->staffSignIn('staff@example.org');
        $customer = $this->jarCookie(self::REMEMBER)->getValue();
        $staff = $this->jarCookie(self::STAFF_REMEMBER)->getValue();
        $rows = $this->deviceRows();
        self::assertCount(2, $rows);
        $sessions = [self::sessions('customer_session'), self::sessions('app_session')];

        foreach ([$customer, $this->forged($customer)] as $value) {
            $this->only(self::STAFF_REMEMBER, $value);
            self::assertSame(401, $this->client->request('GET', '/api/me')->getStatusCode());
            self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/session')->getContent());
            self::assertSame($rows, $this->deviceRows(), 'The staff area neither rotates nor removes a device of the customer area.');
        }

        foreach ([$staff, $this->forged($staff)] as $value) {
            $this->only(self::REMEMBER, $value);
            self::assertSame(401, $this->client->request('GET', self::DEVICES)->getStatusCode());
            self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/customer/session')->getContent());
            self::assertSame($rows, $this->deviceRows(), 'The customer area neither rotates nor removes a device of the staff area.');
        }
        self::assertSame($sessions, [self::sessions('customer_session'), self::sessions('app_session')], 'No session came from a foreign cookie.');
    }

    public function testAReplayAfterRotationEndsTheDevicesOfItsOwnAreaOnly(): void
    {
        $ids = self::customerWith('carla@example.org');
        $staff = self::staff('staff@example.org');
        self::customerSignIn($this->client, 'carla@example.org', override: ['remember' => true]);
        $this->staffSignIn('staff@example.org');

        // The customer cookie is replayed: every device of that customer account ends, the staff member stays.
        $this->replay(self::REMEMBER, self::SESSION, (string) $ids['account'], self::DEVICES);
        self::assertSame([0, 1], [$this->devicesOf((string) $ids['account']), $this->devicesOf($staff)]);
        self::assertSame(200, $this->client->request('GET', '/api/me')->getStatusCode(), 'The staff session is untouched.');

        // The staff cookie is replayed: the customer, signed in again, stays.
        self::customerSignIn($this->client, 'carla@example.org', override: ['remember' => true]);
        $this->replay(self::STAFF_REMEMBER, self::STAFF_SESSION, $staff, '/api/me');
        self::assertSame([1, 0], [$this->devicesOf((string) $ids['account']), $this->devicesOf($staff)]);
        self::assertSame(200, $this->client->request('GET', self::DEVICES)->getStatusCode(), 'The customer session is untouched.');
    }

    /** @return iterable<string, array{string}> */
    public static function accountChanges(): iterable
    {
        yield 'a raised security version' => ['UPDATE customer_account SET security_version = security_version + 1 WHERE id = :account'];

        yield 'a deactivated account' => ["UPDATE customer_account SET status = 'deactivated' WHERE id = :account"];

        yield 'a customer in the trash' => ["UPDATE customer SET status = 'trash' WHERE id = :customer"];

        yield 'a deleted account' => ['DELETE FROM customer_account WHERE id = :account'];
    }

    #[DataProvider('accountChanges')]
    public function testARememberedSignInDoesNotOutliveItsAccount(string $change): void
    {
        $ids = self::customerWith('carla@example.org');
        self::customerSignIn($this->client, 'carla@example.org', override: ['remember' => true]);
        $parameters = str_contains($change, ':customer') ? ['customer' => $ids['customer']] : ['account' => $ids['account']];
        self::db()->executeStatement($change, $parameters);
        $this->drop(self::SESSION);

        self::assertSame(401, $this->client->request('GET', self::DEVICES)->getStatusCode());
        self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/customer/session')->getContent());
    }

    /**
     * Plan 31, section 5.2: `__Host-bx_customer_remember` is cleared on device end. The answer that ends the device of
     * this browser takes the cookie of its remembered sign-in along, and nothing of the staff area.
     */
    public function testEndingTheDeviceOfThisBrowserClearsItsRememberCookieAndNoStaffCookie(): void
    {
        $ids = self::customerWith('carla@example.org');
        $staff = self::staff('staff@example.org');
        self::customerSignIn($this->client, 'carla@example.org', override: ['remember' => true]);
        $this->staffSignIn('staff@example.org');
        $old = clone $this->jarCookie(self::REMEMBER);
        $staffCookies = [$this->jarCookie(self::STAFF_SESSION)->getValue(), $this->jarCookie(self::STAFF_REMEMBER)->getValue()];
        $current = $this->client->request('GET', self::DEVICES)->toArray()['items'][0]['id'];
        $second = $this->device((string) $ids['account']);

        // Another device of the account ends: the cookie of this browser stays.
        $other = $this->post(self::DEVICES . '/' . $second . '/end');
        self::assertSame([204, []], [$other->getStatusCode(), $other->getHeaders()['set-cookie'] ?? []]);

        $ended = $this->post(self::DEVICES . '/' . $current . '/end');
        self::assertSame(204, $ended->getStatusCode());
        $cookies = $ended->getHeaders()['set-cookie'] ?? [];
        $cleared = array_values(array_filter($cookies, static fn (string $cookie): bool => str_starts_with($cookie, self::REMEMBER . '=')));
        self::assertCount(1, $cleared);
        self::assertMatchesRegularExpression('~^' . self::REMEMBER . '=deleted; expires=[^;]+; Max-Age=0; path=/; secure; httponly; samesite=strict$~', $cleared[0]);
        self::assertLessThan(time(), strtotime((string) preg_replace('~^.*expires=([^;]+);.*$~', '$1', $cleared[0])), 'It expired in the past.');

        foreach ($cookies as $cookie) {
            self::assertStringStartsNotWith(self::STAFF_SESSION . '=', $cookie);
            self::assertStringStartsNotWith(self::STAFF_REMEMBER . '=', $cookie);
        }
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        self::assertNull($jar->get(self::REMEMBER, '/', 'localhost'), 'The browser has dropped it.');
        self::assertSame($staffCookies, [$this->jarCookie(self::STAFF_SESSION)->getValue(), $this->jarCookie(self::STAFF_REMEMBER)->getValue()]);
        self::assertSame([0, 1], [$this->devicesOf((string) $ids['account']), $this->devicesOf($staff)]);
        self::assertSame(200, $this->client->request('GET', '/api/me')->getStatusCode(), 'The staff member stays signed in.');
        self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/customer/session')->getContent());

        $this->only(self::REMEMBER, $old->getValue());
        self::assertSame(401, $this->client->request('GET', self::DEVICES)->getStatusCode(), 'And the cookie of before restores nothing.');
    }

    public function testSignOutEndsTheDeviceAndItsRememberedSignIn(): void
    {
        $ids = self::customerWith('carla@example.org');
        self::customerSignIn($this->client, 'carla@example.org', override: ['remember' => true]);
        $old = clone $this->jarCookie(self::REMEMBER);

        $out = self::customerSignOut($this->client);
        self::assertSame(204, $out->getStatusCode());
        self::assertStringContainsString(self::REMEMBER . '=deleted', implode("\n", $out->getHeaders()['set-cookie'] ?? []));
        self::assertSame(0, $this->devicesOf((string) $ids['account']));

        $this->only(self::REMEMBER, $old->getValue());
        self::assertSame(401, $this->client->request('GET', self::DEVICES)->getStatusCode(), 'The cookie of before the sign-out restores nothing.');

        // A new sign-in without "stay signed in" also ends a remembered sign-in the browser still carries.
        self::customerSignIn($this->client, 'carla@example.org', override: ['remember' => true]);
        $signedIn = self::customerSignIn($this->client, 'carla@example.org');
        self::assertStringContainsString(self::REMEMBER . '=deleted', implode("\n", $signedIn->getHeaders()['set-cookie'] ?? []));
        self::assertSame(1, $this->devicesOf((string) $ids['account']), 'One device, the one of the new session.');
        self::assertNull(self::db()->fetchOne('SELECT series FROM remember_device WHERE user_id = ?', [$ids['account']]));
    }

    public function testStaffEndEverySessionAndDeviceOfACustomer(): void
    {
        $ids = self::customerWith('carla@example.org');
        $guest = self::customerWith('guest@example.org', null);
        $trashed = self::customerWith('gone@example.org', 'active', 'trash');
        self::customerSignIn($this->client, 'carla@example.org', override: ['remember' => true]);
        $remember = $this->jarCookie(self::REMEMBER)->getValue();
        $path = static fn (string $customer, ?string $person = null): string => '/api/admin/customers/' . $customer . '/persons/' . ($person ?? $customer) . '/end-sessions';

        self::assertSame(401, $this->post($path($ids['customer'], $ids['person']))->getStatusCode(), 'A customer session is no staff session.');

        self::signInAs($this->client, self::staff('editor@example.org', profiles: [Profile::Editorial]));
        self::assertSame(403, $this->post($path($ids['customer'], $ids['person']))->getStatusCode(), 'Without `customers.write`.');
        self::assertSame(1, $this->devicesOf((string) $ids['account']));

        $admin = self::staff('admin@example.org');
        self::signInAs($this->client, $admin);
        self::assertSame(409, ($refused = $this->post($path($guest['customer'], $guest['person'])))->getStatusCode());
        self::assertSame('state_conflict', $refused->toArray(false)['code']);
        self::assertSame(404, $this->post($path($trashed['customer'], $trashed['person']))->getStatusCode());
        self::assertSame(404, $this->post($path($guest['customer'], $ids['person']))->getStatusCode(), 'A person of another customer (R-31-138).');
        self::assertSame(404, $this->post($path($ids['customer']))->getStatusCode(), 'The id of the customer names nobody (R-31-118).');
        self::assertSame(404, $this->post($path(Uuid::v7()->toRfc4122()))->getStatusCode());
        self::assertSame(404, $this->post($path($admin))->getStatusCode(), 'A staff account is no customer.');

        self::customerAreaOn(false);
        self::assertSame(404, $this->post($path($ids['customer'], $ids['person']))->getStatusCode(), 'With the customer area off.');
        self::customerAreaOn();
        self::getContainer()->get(ModuleStates::class)->save(ModuleRegistry::CUSTOMERS, false);
        self::assertSame(404, $this->post($path($ids['customer'], $ids['person']))->getStatusCode(), 'With Customers off.');
        self::getContainer()->get(ModuleStates::class)->save(ModuleRegistry::CUSTOMERS, true);
        self::assertSame([1, 1], [$this->devicesOf((string) $ids['account']), (int) self::db()->fetchOne('SELECT security_version FROM customer_account WHERE id = ?', [$ids['account']])], 'No refusal changed anything.');
        self::assertSame(1, (int) self::db()->fetchOne('SELECT security_version FROM customer_account WHERE id = ?', [$trashed['account']]), 'Nor for the customer in the trash: the statement that ends sessions writes only outside it.');

        self::assertSame(200, $this->client->request('GET', self::DEVICES)->getStatusCode(), 'Until then the customer is signed in.');
        $ended = $this->post($path($ids['customer'], $ids['person']));
        self::assertSame(204, $ended->getStatusCode());
        self::assertSame('', $ended->getContent());
        self::assertSame([0, 2], [$this->devicesOf((string) $ids['account']), (int) self::db()->fetchOne('SELECT security_version FROM customer_account WHERE id = ?', [$ids['account']])]);
        self::assertSame(200, $this->client->request('GET', '/api/me')->getStatusCode(), 'The staff member stays signed in.');

        self::assertSame(401, $this->client->request('GET', self::DEVICES)->getStatusCode(), 'The session of the customer has ended.');
        $this->client->getKernelBrowser()->getCookieJar()->set(new Cookie(self::REMEMBER, $remember, null, '/', 'localhost', true, true));
        self::assertSame(401, $this->client->request('GET', self::DEVICES)->getStatusCode(), 'And so has "stay signed in".');
        self::assertSame(200, self::customerSignIn($this->client, 'carla@example.org')->getStatusCode(), 'The customer can sign in again.');
    }

    public function testARememberedStaffSessionNeedsTheStepUpToEndACustomersSessions(): void
    {
        $ids = self::customerWith('carla@example.org');
        self::staff('admin@example.org');
        $this->staffSignIn('admin@example.org');
        $this->drop(self::STAFF_SESSION);

        $refused = $this->post('/api/admin/customers/' . $ids['customer'] . '/persons/' . $ids['person'] . '/end-sessions');
        self::assertSame(403, $refused->getStatusCode());
        self::assertSame('password_confirmation_required', $refused->toArray(false)['code']);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT security_version FROM customer_account WHERE id = ?', [$ids['account']]));
    }

    public function testAStaffSessionReachesNoDeviceRouteOfTheCustomerArea(): void
    {
        self::customerWith('carla@example.org');
        self::signInAs($this->client, self::staff('admin@example.org'));

        self::assertSame(401, $this->client->request('GET', self::DEVICES)->getStatusCode());
        self::assertSame(401, $this->post(self::DEVICES . '/end-others')->getStatusCode());
        self::assertSame(401, $this->post('/api/customer/login/confirm', ['password' => self::PASSWORD])->getStatusCode());
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /**
     * The replay of a rotated remember cookie, as RememberedDevicesTest does it for the staff area: use the cookie once
     * so that it rotates, then send the value of before again after the grace period of 60 seconds.
     */
    private function replay(string $cookie, string $session, string $account, string $path): void
    {
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $old = clone $this->jarCookie($cookie);
        $integer = ParameterType::INTEGER;
        self::db()->executeStatement('UPDATE remember_device SET token_used_at = ? WHERE user_id = ?', [time() - 120, $account], [$integer, ParameterType::STRING]);
        $this->drop($session);
        self::assertSame(200, $this->client->request('GET', $path)->getStatusCode());
        self::assertNotSame($old->getValue(), $this->jarCookie($cookie)->getValue(), 'The validator rotates on a resumed use.');

        self::db()->executeStatement('UPDATE remember_device SET token_used_at = ? WHERE user_id = ?', [time() - 61, $account], [$integer, ParameterType::STRING]);
        $this->drop($session);
        $jar->set($old);
        self::assertSame(401, $this->client->request('GET', $path)->getStatusCode());
        $logger = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logger);
        $records = json_encode($logger->getRecords(), \JSON_THROW_ON_ERROR);
        self::assertStringContainsString('remember_me_theft', $records);
        self::assertStringNotContainsString($old->getValue(), $records, 'No remembered credential enters the log.');
    }

    /** The form tokens of this class are forged for the clock its container was given, the wall clock. */
    private static function now(): int
    {
        return self::getContainer()->get(Clock::class)->now()->getTimestamp();
    }

    private function staffSignIn(string $email): void
    {
        $response = $this->client->request('POST', '/api/login', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'json' => self::credentials($email, self::PASSWORD, ['remember' => true])]);
        self::assertSame(200, $response->getStatusCode());
    }

    /** @param array<string, mixed> $body */
    private function post(string $path, array $body = []): ResponseInterface
    {
        return $this->client->request('POST', $path, ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR)]);
    }

    private function jarCookie(string $name): Cookie
    {
        return $this->client->getKernelBrowser()->getCookieJar()->get($name, '/', 'localhost') ?? throw new \LogicException('Missing cookie ' . $name . '.');
    }

    private function drop(string $name): void
    {
        $this->client->getKernelBrowser()->getCookieJar()->expire($name, '/', 'localhost');
    }

    /** A browser that carries this one cookie and nothing else. */
    private function only(string $name, string $value): void
    {
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $jar->clear();
        $jar->set(new Cookie($name, $value, null, '/', 'localhost', true, true));
    }

    /** The same series with another validator: what a thief of an old cookie would send. */
    private function forged(string $cookie): string
    {
        $details = RememberMeDetails::fromRawCookie($cookie);
        [$series, $validator] = explode(':', $details->getValue(), 2);

        return new RememberMeDetails($details->getUserIdentifier(), $details->getExpires(), $series . ':' . strrev($validator))->toString();
    }

    private function device(string $account, string $entry = 'account', int $version = 1): string
    {
        $id = Uuid::v7()->toRfc4122();
        $now = time();
        $integer = ParameterType::INTEGER;
        self::db()->insert(
            'remember_device',
            ['id' => $id, 'user_id' => $account, 'label' => 'Browser', 'entry' => $entry, 'created_at' => $now - 10, 'last_used_at' => $now - 10, 'expires_at' => $now + 3600, 'security_version' => $version],
            ['created_at' => $integer, 'last_used_at' => $integer, 'expires_at' => $integer, 'security_version' => $integer],
        );

        return $id;
    }

    private function devicesOf(string $account): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$account]);
    }

    /** @return list<string> the ids in the order they were created */
    private function deviceIds(): array
    {
        return array_map(strval(...), self::db()->fetchFirstColumn('SELECT id FROM remember_device ORDER BY id'));
    }

    /** @return list<array<string, mixed>> every device with what a rotation or a removal would change */
    private function deviceRows(): array
    {
        return self::db()->fetchAllAssociative('SELECT id, user_id, entry, series, validator_hash, previous_validator_hash, token_used_at FROM remember_device ORDER BY id');
    }
}
