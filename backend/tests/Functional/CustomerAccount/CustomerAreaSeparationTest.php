<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\RequestArea;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\SecurityBundle\Security\FirewallMap;
use Symfony\Component\BrowserKit\Cookie;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Routing\RouterInterface;

/**
 * Two firewalls side by side (#2508; plan 31, section 5): a customer cookie on a staff path, or the reverse, never
 * gives a session (AK-31-03, AK-31-07), signing in or out of one area leaves the other alone (AK-31-04), and a path is
 * placed in one area by one function (AK-31-05).
 */
#[Group('critical')]
final class CustomerAreaSeparationTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    private const string STAFF_COOKIE = '__Host-bx_session';

    private const string CUSTOMER_COOKIE = '__Host-bx_customer';

    private const array PROBLEM_KEYS = ['type', 'title', 'status', 'detail'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
    }

    public function testEachBrowserStateGetsTheAnswersOfThePlan(): void
    {
        self::customerWith('carla@example.org');
        self::staff('staff@example.org');
        $answers = fn (): array => array_map(fn (string $path): string => $this->client->request('GET', $path)->getStatusCode() . ('/api/customer/session' === $path ? ' ' . $this->client->request('GET', $path)->getContent() : ''), ['/api/admin/users', '/api/me', ProbeKernel::ROUTE_CUSTOMER, '/api/customer/session']);

        self::assertSame(['401', '401', '401', '200 {"authenticated":false}'], $answers(), 'No cookie.');
        self::assertArrayNotHasKey('set-cookie', $this->client->request('GET', '/api/customer/session')->getHeaders());
        self::assertSame([], $this->client->getKernelBrowser()->getCookieJar()->all(), 'A refused visitor gets no session cookie in either area.');
        self::assertSame([0, 0], [self::sessions('customer_session'), self::sessions('app_session')], 'And no session row.');

        self::assertSame(200, self::customerSignIn($this->client, 'carla@example.org')->getStatusCode());
        self::assertSame(['401', '401', '200', '200 {"authenticated":true,"displayName":"Carla Customer"}'], $answers(), 'Customer cookie only.');
        self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/session')->getContent(), 'The staff discovery does not read a customer session.');

        $this->staffSignIn('staff@example.org');
        self::assertSame(['200', '200', '200', '200 {"authenticated":true,"displayName":"Carla Customer"}'], $answers(), 'Both cookies.');

        self::assertSame(204, self::customerSignOut($this->client)->getStatusCode());
        self::assertSame(['200', '200', '401', '200 {"authenticated":false}'], $answers(), 'Staff cookie only.');
        self::assertNull($this->client->getKernelBrowser()->getCookieJar()->get(self::CUSTOMER_COOKIE, '/', 'localhost'));
    }

    public function testASessionIdOfOneAreaUnderTheCookieOfTheOtherGivesNoSessionAndChangesNoRow(): void
    {
        self::customerWith('carla@example.org');
        self::staff('staff@example.org');
        $this->staffSignIn('staff@example.org');
        self::assertSame(200, self::customerSignIn($this->client, 'carla@example.org')->getStatusCode());
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $staffId = $jar->get(self::STAFF_COOKIE, '/', 'localhost')?->getValue() ?? throw new \LogicException('Missing staff session.');
        $customerId = $jar->get(self::CUSTOMER_COOKIE, '/', 'localhost')?->getValue() ?? throw new \LogicException('Missing customer session.');
        self::assertNotSame($staffId, $customerId);
        $staffRow = self::sessionRow('app_session', $staffId);
        $customerRow = self::sessionRow('customer_session', $customerId);
        self::assertNotNull($staffRow);
        self::assertNotNull($customerRow);

        // The staff id as the customer cookie, alone and beside the real staff cookie.
        foreach ([false, true] as $both) {
            $jar->clear();
            $this->cookie(self::CUSTOMER_COOKIE, $staffId);

            if ($both) {
                $this->cookie(self::STAFF_COOKIE, $staffId);
            }
            self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/customer/session')->getContent());
            $refused = $this->client->request('GET', ProbeKernel::ROUTE_CUSTOMER);
            self::assertSame(401, $refused->getStatusCode());
            self::assertSame(self::PROBLEM_KEYS, array_keys($refused->toArray(false)), 'A 401 without data.');
            self::assertSame(204, self::customerSignOut($this->client)->getStatusCode(), 'A sign-out with the foreign id destroys nothing.');
            self::assertSame($staffRow, self::sessionRow('app_session', $staffId), 'The staff row is unchanged in data, time and existence.');
            self::assertNull(self::sessionRow('customer_session', $staffId), 'The id was never written to the customer table.');
        }

        // The customer id as the staff cookie, alone and beside the real customer cookie.
        foreach ([false, true] as $both) {
            $jar->clear();
            $this->cookie(self::STAFF_COOKIE, $customerId);

            if ($both) {
                $this->cookie(self::CUSTOMER_COOKIE, $customerId);
            }
            self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/session')->getContent());

            foreach (['/api/me', '/api/admin/users', '/api/admin/customers'] as $path) {
                $refused = $this->client->request('GET', $path);
                self::assertSame(401, $refused->getStatusCode(), $path);
                self::assertSame(self::PROBLEM_KEYS, array_keys($refused->toArray(false)), $path);
            }
            self::assertSame(204, $this->client->request('POST', '/api/logout', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => '{}'])->getStatusCode());
            self::assertSame($customerRow, self::sessionRow('customer_session', $customerId), 'The customer row is unchanged in data, time and existence.');
            self::assertNull(self::sessionRow('app_session', $customerId));
        }

        // Both real cookies still work: nothing was destroyed on the way.
        $jar->clear();
        $this->cookie(self::STAFF_COOKIE, $staffId);
        $this->cookie(self::CUSTOMER_COOKIE, $customerId);
        self::assertSame(200, $this->client->request('GET', '/api/me')->getStatusCode());
        self::assertSame(200, $this->client->request('GET', ProbeKernel::ROUTE_CUSTOMER)->getStatusCode());
    }

    public function testSigningInOrOutOfOneAreaLeavesTheOtherAreasRowAndCookiesAlone(): void
    {
        $ids = self::customerWith('carla@example.org');
        self::staff('staff@example.org');
        $this->staffSignIn('staff@example.org', remember: true);
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $staffId = $jar->get(self::STAFF_COOKIE, '/', 'localhost')?->getValue() ?? throw new \LogicException('Missing staff session.');
        $remember = $jar->get('__Host-bx_remember', '/', 'localhost')?->getValue() ?? throw new \LogicException('Missing remember cookie.');
        $staffRow = self::sessionRow('app_session', $staffId);
        // The devices of the staff area; a customer sign-in adds a row of its own entry and touches none of these (#2509).
        $devices = self::db()->fetchAllAssociative("SELECT * FROM remember_device WHERE entry <> 'account' ORDER BY id");
        self::assertNotSame([], $devices);
        $unchanged = function (string $step) use ($jar, $staffId, $remember, $staffRow, $devices): void {
            self::assertSame($staffRow, self::sessionRow('app_session', $staffId), $step . ': the staff row.');
            self::assertSame($staffId, $jar->get(self::STAFF_COOKIE, '/', 'localhost')?->getValue(), $step . ': the staff cookie.');
            self::assertSame($remember, $jar->get('__Host-bx_remember', '/', 'localhost')?->getValue(), $step . ': the remember cookie.');
            self::assertSame($devices, self::db()->fetchAllAssociative("SELECT * FROM remember_device WHERE entry <> 'account' ORDER BY id"), $step . ': the devices.');
        };

        $signedIn = self::customerSignIn($this->client, 'carla@example.org');
        self::assertSame(200, $signedIn->getStatusCode());
        self::assertCount(1, $signedIn->getHeaders()['set-cookie'], 'Only the customer cookie is set.');
        self::assertSame([$ids['account']], self::db()->fetchFirstColumn("SELECT user_id FROM remember_device WHERE entry = 'account'"), 'The customer has a device of the customer area.');
        $unchanged('customer sign-in');
        $this->client->request('GET', '/api/customer/session');
        $this->client->request('GET', ProbeKernel::ROUTE_CUSTOMER);
        $unchanged('customer requests');

        // A deactivation ends the customer session at the next request, in the customer table only.
        self::db()->executeStatement('UPDATE customer_account SET status = ? WHERE id = ?', ['deactivated', $ids['account']]);
        self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/customer/session')->getContent());
        self::assertSame(0, self::sessions('customer_session'), 'The stored session is destroyed.');
        $unchanged('customer deactivation');
        self::db()->executeStatement('UPDATE customer_account SET status = ? WHERE id = ?', ['active', $ids['account']]);

        // So do a raised security version (a password reset) and a customer in the trash (R-31-59).
        foreach (['UPDATE customer_account SET security_version = security_version + 1', "UPDATE customer SET status = 'trash'"] as $change) {
            self::db()->executeStatement("UPDATE customer SET status = 'active'");
            self::assertSame(200, self::customerSignIn($this->client, 'carla@example.org')->getStatusCode());
            self::db()->executeStatement($change);
            self::assertSame(401, $this->client->request('GET', ProbeKernel::ROUTE_CUSTOMER)->getStatusCode(), $change);
            self::assertSame(0, self::sessions('customer_session'), $change);
            $unchanged($change);
        }
        self::db()->executeStatement("UPDATE customer SET status = 'active'");
        self::assertSame(200, self::customerSignIn($this->client, 'carla@example.org')->getStatusCode());
        self::assertSame(204, self::customerSignOut($this->client)->getStatusCode());
        $unchanged('customer sign-out');
        self::assertSame(200, $this->client->request('GET', '/api/me')->getStatusCode());

        // The reverse: staff sign-out, and a staff deactivation, leave the customer session alone.
        self::assertSame(200, self::customerSignIn($this->client, 'carla@example.org')->getStatusCode());
        $customerId = $jar->get(self::CUSTOMER_COOKIE, '/', 'localhost')?->getValue() ?? throw new \LogicException('Missing customer session.');
        $customerRow = self::sessionRow('customer_session', $customerId);
        $signedOut = $this->client->request('POST', '/api/logout', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => '{}']);
        self::assertSame(204, $signedOut->getStatusCode());
        self::assertStringNotContainsString(self::CUSTOMER_COOKIE, implode(';', $signedOut->getHeaders()['set-cookie'] ?? []), 'The staff sign-out clears no customer cookie.');
        self::assertSame(0, self::sessions('app_session'));
        self::assertSame($customerRow, self::sessionRow('customer_session', $customerId));
        self::assertSame($customerId, $jar->get(self::CUSTOMER_COOKIE, '/', 'localhost')?->getValue());
        $this->staffSignIn('staff@example.org');
        self::db()->executeStatement("UPDATE app_user SET status = 'deactivated'");
        self::assertSame(401, $this->client->request('GET', '/api/me')->getStatusCode());
        self::assertSame($customerRow, self::sessionRow('customer_session', $customerId));
        self::assertSame(200, $this->client->request('GET', ProbeKernel::ROUTE_CUSTOMER)->getStatusCode());
    }

    public function testACustomerSessionReachesNoStaffRoute(): void
    {
        self::customerWith('carla@example.org');
        self::assertSame(200, self::customerSignIn($this->client, 'carla@example.org')->getStatusCode());
        $checked = 0;
        $statuses = [];
        $open = [];

        foreach (self::getContainer()->get(RouterInterface::class)->getRouteCollection()->all() as $name => $route) {
            $path = preg_replace('~\.\{_format\}$~', '', $route->getPath()) ?? $route->getPath();

            if (1 !== preg_match('~^/api/(?:admin|me|account|login/confirm)(?:/|$)~', $path) || str_contains($name, 'probe')) {
                continue;
            }
            $path = (string) preg_replace_callback('~\{(\w+)\}~', static fn (array $match): string => match (true) {
                'locale' === $match[1] => 'en',
                'entry' === $match[1]  => 'account',
                default                => '0190a000-0000-7000-8000-000000000001',
            }, $path);

            foreach ([] === $route->getMethods() ? ['GET'] : $route->getMethods() as $method) {
                $response = $this->client->request($method, $path, \in_array($method, ['GET', 'HEAD'], true) ? [] : ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'], 'body' => '{}']);
                $status = $response->getStatusCode();
                $statuses[$status] = ($statuses[$status] ?? 0) + 1;
                // 401 for every route that is served; a route of a module that is off, or whose requirements the
                // placeholder id does not meet, is 404 before any authentication. Media uploads answer their
                // documented 403 to a missing upload header before the firewall. The rows of today's accounts that
                // need no session refuse the empty body with 422, as they do for everybody.
                self::assertContains($status, [401, 404, 403, 422], $method . ' ' . $path);

                if (422 === $status) {
                    $open[] = $method . ' ' . $path;
                }

                if ('HEAD' !== $method) {
                    $body = $response->toArray(false);
                    self::assertSame([], array_diff(array_keys($body), [...self::PROBLEM_KEYS, 'code', 'origin']), $method . ' ' . $path . ': a body without data.');
                    self::assertSame($status, $body['status'], $method . ' ' . $path);
                }
                ++$checked;
            }
        }
        self::assertGreaterThan(150, $checked, 'Every staff route was asked.');
        sort($open);
        self::assertSame([
            'POST /api/account/confirm',
            'POST /api/account/confirm/check',
            'POST /api/account/email/account/check',
            'POST /api/account/email/account/confirm',
            'POST /api/account/register',
        ], $open, 'Only the rows without a session answer something else than "sign in" or "unknown".');
        self::assertGreaterThan(100, $statuses[401] ?? 0);
        self::assertLessThanOrEqual(3, $statuses[403] ?? 0, 'Only the upload routes answer 403: ' . json_encode($statuses, \JSON_THROW_ON_ERROR));
        self::assertSame(1, self::sessions('customer_session'));
        self::assertSame(0, self::sessions('app_session'), 'No staff session was started on the way.');
    }

    /**
     * The other direction: every route of the customer area is asked with a staff session, taken from the route
     * collection, so a new route joins without a list to keep (R-31-10, R-31-22).
     */
    public function testAStaffSessionReachesNoCustomerRoute(): void
    {
        self::customerWith('carla@example.org');
        self::staff('staff@example.org');
        $this->staffSignIn('staff@example.org');
        $staffId = $this->client->getKernelBrowser()->getCookieJar()->get(self::STAFF_COOKIE, '/', 'localhost')?->getValue() ?? throw new \LogicException('Missing staff session.');
        $open = [];
        $closed = 0;

        foreach (self::getContainer()->get(RouterInterface::class)->getRouteCollection()->all() as $name => $route) {
            $path = preg_replace('~\.\{_format\}$~', '', $route->getPath()) ?? $route->getPath();

            if (!RequestArea::isCustomer($path) || str_contains($name, 'probe')) {
                continue;
            }
            $path = (string) preg_replace('~\{\w+\}~', '0190a000-0000-7000-8000-000000000001', $path);

            foreach ([] === $route->getMethods() ? ['GET'] : $route->getMethods() as $method) {
                $response = $this->client->request($method, $path, \in_array($method, ['GET', 'HEAD'], true) ? [] : ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'], 'body' => '{}']);
                $status = $response->getStatusCode();
                self::assertStringNotContainsString(self::CUSTOMER_COOKIE, implode(';', $response->getHeaders(false)['set-cookie'] ?? []), $method . ' ' . $path);

                // The two link rows answer for themselves: "sign in first" is their own 401, with its code (R-31-39).
                if (401 !== $status || 'sign_in_required' === ($response->toArray(false)['code'] ?? null)) {
                    $open[$method . ' ' . $path] = $status . ('' === $response->getContent(false) ? '' : ' ' . ($response->toArray(false)['code'] ?? $response->getContent(false)));

                    continue;
                }
                self::assertSame(self::PROBLEM_KEYS, array_keys($response->toArray(false)), $method . ' ' . $path . ': a body without data.');
                ++$closed;
            }
        }
        ksort($open);
        // The rows of plan 31, section 6.1 that need no session: they answer a staff browser as they answer a visitor.
        self::assertSame([
            'GET /api/customer/session'            => '200 {"authenticated":false}',
            'POST /api/customer/confirm'           => '422 token_invalid',
            'POST /api/customer/confirm/check'     => '422 token_invalid',
            'POST /api/customer/email/check'       => '401 sign_in_required',
            'POST /api/customer/email/confirm'     => '401 sign_in_required',
            'POST /api/customer/invitation/accept' => '422 token_invalid',
            'POST /api/customer/invitation/check'  => '422 token_invalid',
            'POST /api/customer/login'             => '422 token_invalid',
            'POST /api/customer/logout'            => '204',
            'POST /api/customer/password/check'    => '422 token_invalid',
            'POST /api/customer/password/forgot'   => '422 token_invalid',
            'POST /api/customer/password/reset'    => '422 token_invalid',
            'POST /api/customer/register'          => '422 token_invalid',
        ], $open);
        self::assertGreaterThanOrEqual(8, $closed, 'Every other route of the area answered 401.');
        self::assertSame(0, self::sessions('customer_session'), 'No customer session was started on the way.');
        self::assertNotNull(self::sessionRow('app_session', $staffId), 'The staff session is still there.');
    }

    public function testAPathIsPlacedInOneAreaByOneFunction(): void
    {
        $map = self::getContainer()->get('security.firewall.map');
        self::assertInstanceOf(FirewallMap::class, $map);
        $firewall = static fn (string $path, string $method = 'GET'): ?string => $map->getFirewallConfig(Request::create($path, $method))?->getName();

        // AK-31-05.
        self::assertSame(['main', 'main', 'customer', 'main'], array_map($firewall, ['/api/customers', '/api/customer%2F..', '/api/%63ustomer/me', '/api/forms/token']));
        $browser = $this->client->getKernelBrowser();
        $get = static function (string $path) use ($browser): \Symfony\Component\HttpFoundation\Response {
            $browser->request('GET', 'https://localhost' . $path, server: ['HTTP_ACCEPT' => 'application/json', 'HTTPS' => 'on']);

            return $browser->getResponse();
        };
        self::assertSame(404, $get('/api/customers')->getStatusCode());
        self::assertSame(404, $get('/api/customer%2F..')->getStatusCode());
        self::assertSame(404, $get('/api/customer%2Fsession')->getStatusCode(), 'An encoded slash reaches no customer route from outside the area.');
        self::assertSame(404, $get('/api%2Fcustomer/session')->getStatusCode());
        self::assertSame(401, $get('/api/%63ustomer/_probe')->getStatusCode());
        self::assertSame('{"authenticated":false}', $get('/api/%63ustomer/session')->getContent());
        $token = $get('/api/forms/token?form=account-login');
        self::assertSame(200, $token->getStatusCode());
        self::assertSame([], $token->headers->getCookies(), 'A request outside both areas starts no session (R-31-19).');

        // The eight anonymous rows are stateless with every method and spelling; nothing else is.
        foreach (['register', 'confirm/check', 'confirm', 'password/forgot', 'password/check', 'password/reset', 'invitation/check', 'invitation/accept'] as $row) {
            foreach (['POST', 'GET', 'DELETE'] as $method) {
                self::assertSame('customer_links', $firewall('/api/customer/' . $row, $method), $method . ' ' . $row);
            }
            self::assertSame('customer_links', $firewall('/api/%63ustomer/' . rawurlencode($row), 'POST'));
            self::assertSame('customer', $firewall('/api/customer/' . $row . '/', 'POST'));
            self::assertSame('customer', $firewall('/api/customer/' . $row . 'x', 'POST'));
        }

        foreach (['/api/customer', '/api/customer/', '/api/customer/login', '/api/customer/logout', '/api/customer/session', '/api/customer/me', '/api/customer/email/check', '/api/customer/register%0A'] as $path) {
            self::assertSame('customer', $firewall($path, 'POST'), $path);
        }

        foreach (['/api/login', '/api/logout', '/api/me', '/api/session', '/api/admin/customers', '/api/account/profile'] as $path) {
            self::assertSame('staff', $firewall($path, 'POST'), $path . ': the staff firewall is the one of today.');
        }
        self::assertSame('account_links', $firewall('/api/account/register', 'POST'));
    }

    public function testACustomerRouteWithoutAnActionOrWithAStaffActionStaysClosed(): void
    {
        self::customerWith('carla@example.org');
        self::staff('staff@example.org');

        foreach ([ProbeKernel::ROUTE_CUSTOMER, ProbeKernel::ROUTE_CUSTOMER_STAFF_ACTION, ProbeKernel::ROUTE_CUSTOMER_NO_ACTION] as $path) {
            self::assertSame(401, $this->client->request('GET', $path)->getStatusCode(), $path . ' without a session.');
        }
        $this->staffSignIn('staff@example.org');

        foreach ([ProbeKernel::ROUTE_CUSTOMER, ProbeKernel::ROUTE_CUSTOMER_STAFF_ACTION, ProbeKernel::ROUTE_CUSTOMER_NO_ACTION] as $path) {
            self::assertSame(401, $this->client->request('GET', $path)->getStatusCode(), $path . ' with a staff session only: the action `me.read` of staff opens nothing here.');
        }
        self::assertSame(200, self::customerSignIn($this->client, 'carla@example.org')->getStatusCode());
        self::assertSame(200, $this->client->request('GET', ProbeKernel::ROUTE_CUSTOMER)->getStatusCode());

        foreach ([ProbeKernel::ROUTE_CUSTOMER_STAFF_ACTION, ProbeKernel::ROUTE_CUSTOMER_NO_ACTION] as $path) {
            $refused = $this->client->request('GET', $path);
            self::assertSame(403, $refused->getStatusCode(), $path . ': signed in without the action (R-31-23).');
            self::assertSame(self::PROBLEM_KEYS, array_keys($refused->toArray(false)));
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    private function staffSignIn(string $email, bool $remember = false): void
    {
        $response = $this->client->request('POST', '/api/login', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'json' => self::credentials($email, self::PASSWORD, $remember ? ['remember' => true] : [])]);
        self::assertSame(200, $response->getStatusCode());
        self::assertStringNotContainsString(self::CUSTOMER_COOKIE, implode(';', $response->getHeaders()['set-cookie'] ?? []), 'The staff sign-in sets no customer cookie.');
    }

    private function cookie(string $name, string $value): void
    {
        $this->client->getKernelBrowser()->getCookieJar()->set(new Cookie($name, $value, null, '/', 'localhost', true, true));
    }
}
