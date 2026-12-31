<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Infrastructure\RateLimit\DbalLimiterStorage;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\BrokenStorage;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * The customer sign-in with its own cookie and session table (#2508; plan 31, sections 5 to 7): the answers of sign-in,
 * session and sign-out, the one uniform refusal (AK-31-13), the limits (AK-31-14), the form purpose (R-31-33) and the
 * headers of every answer (AK-31-10). The two areas side by side are in CustomerAreaSeparationTest.
 */
#[Group('critical')]
final class CustomerSignInTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    private const string REFUSED = '{"type":"about:blank","title":"Unauthorized","status":401,"detail":"The sign-in was refused.","code":"invalid_credentials"}';

    private const string CANARY = 'canary-customer-5d1c@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private SpyPasswordHasher $hasher;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $this->hasher = new SpyPasswordHasher();
        self::getContainer()->set(PasswordHasher::class, $this->hasher);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
    }

    public function testSignInSessionAndSignOutUseTheCustomerCookieAndTableOnly(): void
    {
        $ids = self::customerWith('carla@example.org');
        $visitor = $this->client->request('GET', '/api/customer/session');
        self::assertSame('{"authenticated":false}', $visitor->getContent());
        self::assertArrayNotHasKey('set-cookie', $visitor->getHeaders(), 'A visitor gets no session.');
        self::assertStringContainsString('no-store', (string) $visitor->getHeaders()['cache-control'][0]);

        $signedIn = self::customerSignIn($this->client, ' Carla@Example.ORG ');
        self::assertSame(200, $signedIn->getStatusCode());
        self::assertSame('{"authenticated":true,"displayName":"Carla Customer"}', $signedIn->getContent());
        self::assertStringContainsString('no-store', (string) $signedIn->getHeaders()['cache-control'][0]);
        $cookies = $signedIn->getHeaders()['set-cookie'];
        self::assertCount(1, $cookies, 'One cookie, the customer session.');
        self::assertMatchesRegularExpression('~^__Host-bx_customer=[A-Za-z0-9,-]{22,}; path=/; secure; httponly; samesite=strict$~', $cookies[0]);
        self::assertSame([1, 0], [self::sessions('customer_session'), self::sessions('app_session')]);
        $id = $this->cookie('__Host-bx_customer');
        self::assertNotNull(self::sessionRow('customer_session', $id));
        self::assertStringNotContainsString('carla', self::sessionRow('customer_session', $id)['data'] ?? '', 'The session holds ids, no address.');
        self::assertNotNull(self::db()->fetchOne('SELECT last_login_at FROM customer_account WHERE id = ?', [$ids['account']]));

        self::assertSame('{"authenticated":true,"displayName":"Carla Customer"}', $this->client->request('GET', '/api/customer/session')->getContent());
        self::assertSame(['mutated' => false], $this->client->request('GET', ProbeKernel::ROUTE_CUSTOMER)->toArray(), 'An action of the customer account.');

        $signedOut = self::customerSignOut($this->client);
        self::assertSame(204, $signedOut->getStatusCode());
        self::assertStringContainsString('no-store', (string) $signedOut->getHeaders()['cache-control'][0]);
        self::assertStringStartsWith('__Host-bx_customer=deleted;', $signedOut->getHeaders()['set-cookie'][0]);
        self::assertMatchesRegularExpression('~; path=/; secure; httponly; samesite=strict$~', $signedOut->getHeaders()['set-cookie'][0]);
        self::assertSame(0, self::sessions('customer_session'), 'The row is destroyed, not emptied.');
        self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/customer/session')->getContent());
        self::assertSame(401, $this->client->request('GET', ProbeKernel::ROUTE_CUSTOMER)->getStatusCode());
        $again = self::customerSignOut($this->client);
        self::assertSame(204, $again->getStatusCode(), 'Signing out without a session is the same answer.');
        self::assertArrayNotHasKey('set-cookie', $again->getHeaders(false), 'And it starts no session.');
        self::assertSame(0, self::sessions('customer_session'));
    }

    public function testASecondSignInStartsANewSessionAndTheOldIdIsGone(): void
    {
        self::customerWith('carla@example.org');
        self::assertSame(200, self::customerSignIn($this->client, 'carla@example.org')->getStatusCode());
        $first = $this->cookie('__Host-bx_customer');
        $again = self::customerSignIn($this->client, 'carla@example.org');
        self::assertSame(200, $again->getStatusCode());
        $second = $this->cookie('__Host-bx_customer');
        self::assertNotSame($first, $second, 'A new session id at every sign-in (session fixation).');
        self::assertNull(self::sessionRow('customer_session', $first));
        self::assertSame(1, self::sessions('customer_session'));
    }

    public function testEveryRefusedSignInIsTheSameAnswerWithOnePasswordCheckAndASpentBudget(): void
    {
        self::customerWith('active@example.org');
        self::customerWith('invited@example.org', 'invited');
        self::customerWith('deactivated@example.org', 'deactivated');
        self::customerWith('closed@example.org', 'closed');
        self::customerWith('trashed@example.org', 'active', 'trash');
        self::customerWith('guest@example.org', null);
        self::staff('staff@example.org');
        $cases = [
            'unknown address'       => ['nobody@example.org', self::CUSTOMER_PASSWORD],
            'wrong password'        => ['active@example.org', 'not the right password'],
            'invited account'       => ['invited@example.org', self::CUSTOMER_PASSWORD],
            'deactivated account'   => ['deactivated@example.org', self::CUSTOMER_PASSWORD],
            'unknown account state' => ['closed@example.org', self::CUSTOMER_PASSWORD],
            'customer in the trash' => ['trashed@example.org', self::CUSTOMER_PASSWORD],
            'guest without sign-in' => ['guest@example.org', self::CUSTOMER_PASSWORD],
            'staff-only address'    => ['staff@example.org', self::PASSWORD],
        ];
        $headers = null;

        foreach ($cases as $name => [$email, $password]) {
            $checks = \count($this->hasher->verified);
            $spent = $this->budgetRows('account_login_');
            $response = self::customerSignIn($this->client, $email, $password);
            self::assertSame(401, $response->getStatusCode(), $name);
            self::assertSame(self::REFUSED, $response->getContent(false), $name);
            // `date` and `expires` carry the second of the answer and differ between two requests, whatever the state.
            $answer = array_diff_key($response->getHeaders(false), ['date' => 1, 'expires' => 1, 'x-debug-token' => 1, 'x-debug-token-link' => 1]);
            self::assertSame($headers ??= $answer, $answer, $name . ': the same headers, so nothing tells the states apart.');
            self::assertArrayNotHasKey('set-cookie', $answer, $name);
            self::assertCount($checks + 1, $this->hasher->verified, $name . ': exactly one Argon2id check.');
            self::assertGreaterThan($spent, $this->budgetRows('account_login_'), $name . ': L-SIGNIN is spent.');
        }
        self::assertSame(0, $this->budgetRows('login_'), 'No staff window was touched (R-31-48).');
        self::assertSame([0, 0], [self::sessions('customer_session'), self::sessions('app_session')]);
        self::assertFalse(self::db()->fetchOne('SELECT last_login_at FROM customer_account WHERE last_login_at IS NOT NULL'));
        self::assertSame(200, self::customerSignIn($this->client, 'active@example.org')->getStatusCode(), 'The refusals did not lock the active account out.');
    }

    /**
     * The statement that records a sign-in is its last compare (R-31-56, R-31-59): it writes only for an active account
     * at the security version that was read, whose customer is outside the trash. So a change between the second read
     * and the record is refused also where no lock holds it off.
     */
    public function testASignInIsRecordedOnlyForTheAccountAndTheCustomerAsTheyWereRead(): void
    {
        $accounts = self::getContainer()->get(\App\Core\CustomerAccount\Application\CustomerAccounts::class);
        $at = new \DateTimeImmutable('2031-03-02 09:00:00');
        $cases = [
            'another security version' => [self::customerWith('version@example.org'), 2],
            'an invited account'       => [self::customerWith('invited@example.org', 'invited'), 1],
            'a deactivated account'    => [self::customerWith('deactivated@example.org', 'deactivated'), 1],
            'an unknown account state' => [self::customerWith('closed@example.org', 'closed'), 1],
            'a customer in the trash'  => [self::customerWith('trashed@example.org', 'active', 'trash'), 1],
        ];

        foreach ($cases as $name => [$ids, $version]) {
            self::assertIsString($ids['account']);
            self::assertFalse($accounts->signedIn($ids['account'], $version, $at), $name);
        }
        self::assertFalse(self::db()->fetchOne('SELECT last_login_at FROM customer_account WHERE last_login_at IS NOT NULL'), 'Nothing was written.');

        $active = self::customerWith('active@example.org');
        self::assertIsString($active['account']);
        self::assertTrue($accounts->signedIn($active['account'], 1, $at));
        self::assertSame([$active['account']], self::db()->fetchFirstColumn('SELECT id FROM customer_account WHERE last_login_at IS NOT NULL'));
    }

    public function testMalformedInputIsRefusedBeforeAnyLookupOrHashing(): void
    {
        self::customerWith('carla@example.org');

        foreach ([
            ['email' => 'carla@example.org', 'password' => 'short'],
            ['email' => 'carla@example.org', 'password' => str_repeat('a', 129)],
            ['email' => str_repeat('a', 250) . '@example.org'],
            ['email' => ['carla@example.org']],
            ['password' => 12345678],
            ['remember' => 'yes'],
            ['hp' => 'filled by a bot'],
        ] as $override) {
            $response = self::customerSignIn($this->client, 'carla@example.org', self::CUSTOMER_PASSWORD, $override);
            self::assertSame(self::REFUSED, $response->getContent(false), json_encode($override, \JSON_THROW_ON_ERROR));
        }
        self::assertSame([], $this->hasher->verified);
        self::assertSame(0, self::sessions('customer_session'));

        foreach (['{"email":', '[]', '"text"', '{"a":{"b":{"c":{"d":1}}}}'] as $body) {
            $response = $this->client->request('POST', '/api/customer/login', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => $body]);
            self::assertContains($response->getStatusCode(), [400, 422], $body);
        }
        $large = $this->client->request('POST', '/api/customer/login', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => '{"email":"' . str_repeat('a', 4100) . '"}']);
        self::assertSame(413, $large->getStatusCode());
        self::assertSame([], $this->hasher->verified);
    }

    public function testOnlyTheFormTokenOfTheCustomerSignInIsAccepted(): void
    {
        self::customerWith('carla@example.org');
        $now = self::now();

        foreach (['login', 'account-forgot', 'account-reset', 'register', 'contact'] as $purpose) {
            $response = self::customerSignIn($this->client, 'carla@example.org', self::CUSTOMER_PASSWORD, self::forge($now, $now, $purpose));
            self::assertSame(422, $response->getStatusCode(), $purpose);
            self::assertSame('token_invalid', $response->toArray(false)['code'], $purpose);
        }
        $missing = self::customerSignIn($this->client, 'carla@example.org', self::CUSTOMER_PASSWORD, ['sig' => null]);
        self::assertSame([422, 'token_invalid'], [$missing->getStatusCode(), $missing->toArray(false)['code']]);
        $expired = self::customerSignIn($this->client, 'carla@example.org', self::CUSTOMER_PASSWORD, self::forge($now - 7300, $now - 7300, 'account-login'));
        self::assertSame(422, $expired->getStatusCode());
        // R-31-33: no side effect at all.
        self::assertSame([], $this->hasher->verified);
        self::assertSame(0, $this->budgetRows('account_login_'));
        self::assertSame(0, self::sessions('customer_session'));
        // The staff sign-in keeps refusing nothing it accepted before, and a customer cannot use it.
        $staffEntry = $this->client->request('POST', '/api/login', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'json' => self::credentials('carla@example.org', self::CUSTOMER_PASSWORD)]);
        self::assertSame(401, $staffEntry->getStatusCode(), 'A customer of the person model is no account of the staff sign-in.');
        self::assertSame([0, 0], [self::sessions('customer_session'), self::sessions('app_session')]);
    }

    public function testAnExhaustedWindowAnswers429WithRetryAfterAndLeavesStaffAlone(): void
    {
        self::customerWith('carla@example.org');
        self::staff('staff@example.org');

        for ($i = 0; $i < 5; ++$i) {
            self::assertSame(401, self::customerSignIn($this->client, 'carla@example.org', 'not the right password')->getStatusCode());
        }
        $checks = \count($this->hasher->verified);
        $blocked = self::customerSignIn($this->client, 'Carla@Example.org');
        self::assertSame(429, $blocked->getStatusCode(), 'The account and client window, whatever the spelling.');
        self::assertSame('rate_limited', $blocked->toArray(false)['code']);
        self::assertGreaterThan(0, (int) $blocked->getHeaders(false)['retry-after'][0]);
        self::assertStringContainsString('no-store', (string) $blocked->getHeaders(false)['cache-control'][0]);
        self::assertSame('application/problem+json', $blocked->getHeaders(false)['content-type'][0]);
        self::assertCount($checks, $this->hasher->verified, 'A refused window checks no password.');
        self::assertSame(0, self::sessions('customer_session'));
        $log = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $log);
        self::assertTrue($log->hasWarningThatPasses(static fn (\Monolog\LogRecord $record): bool => 'Customer sign-in budget exceeded.' === $record->message && 'customer_login_budget_exceeded' === $record->context['event']), 'The refusal is logged as the customer area\'s.');
        self::assertFalse($log->hasWarningThatContains('Staff sign-in budget exceeded.'));

        // A forged forwarding header does not open a new client window (TRUSTED_PROXIES is empty in tests).
        $forged = $this->client->request('POST', '/api/customer/login', [
            'headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json', 'X-Forwarded-For' => '203.0.113.77'],
            'json'    => ['email' => 'carla@example.org', 'password' => self::CUSTOMER_PASSWORD, 'hp' => ''] + self::forge(self::now(), self::now(), 'account-login'),
        ]);
        self::assertSame(429, $forged->getStatusCode());

        // R-31-48: the staff sign-in of the same client is not spent.
        $staff = $this->client->request('POST', '/api/login', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'json' => self::credentials('staff@example.org')]);
        self::assertSame(200, $staff->getStatusCode());
        self::assertSame(1, self::sessions('app_session'));
    }

    public function testABrokenLimiterStoreClosesTheDoorBeforeThePasswordCheck(): void
    {
        self::customerWith('carla@example.org');
        self::getContainer()->set(DbalLimiterStorage::class, new BrokenStorage(BrokenStorage::READS));
        $response = self::customerSignIn($this->client, 'carla@example.org');
        self::assertSame(503, $response->getStatusCode());
        self::assertSame('store_unavailable', $response->toArray(false)['code']);
        self::assertStringContainsString('no-store', (string) $response->getHeaders(false)['cache-control'][0]);
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false));
        self::assertSame([], $this->hasher->verified, 'No password was checked.');
        self::assertSame(0, self::sessions('customer_session'));
    }

    public function testMutationsNeedTheSiteOriginAndEveryAnswerIsNoStore(): void
    {
        self::customerWith('carla@example.org');

        foreach (['/api/customer/login', '/api/customer/logout', '/api/%63ustomer/login', '/%61pi/customer/logout'] as $path) {
            foreach ([['Origin' => 'https://evil.example', 'Content-Type' => 'application/json'], ['Content-Type' => 'application/json'], ['Origin' => self::SITE, 'Content-Type' => 'text/plain'], ['Origin' => self::SITE, 'Content-Type' => 'application/x-www-form-urlencoded']] as $headers) {
                // HttpClient normalizes unreserved URI characters; BrowserKit preserves the encoded request target.
                $browser = $this->client->getKernelBrowser();
                $server = ['HTTP_ACCEPT' => 'application/json', 'HTTPS' => 'on'];

                foreach ($headers as $name => $value) {
                    $server['Content-Type' === $name ? 'CONTENT_TYPE' : 'HTTP_' . strtoupper($name)] = $value;
                }
                $browser->request('POST', 'https://localhost' . $path, server: $server, content: '{"broken":');
                self::assertSame($path, $browser->getRequest()->getPathInfo());
                self::assertSame(403, $browser->getResponse()->getStatusCode(), $path . ' ' . json_encode($headers, \JSON_THROW_ON_ERROR) . ': refused before the body is read.');
                self::assertStringContainsString('no-store', (string) $browser->getResponse()->headers->get('Cache-Control'));
                self::assertStringNotContainsString('evil', (string) $browser->getResponse()->getContent());
            }
        }
        self::assertSame([], $this->hasher->verified);
        self::assertSame(0, $this->budgetRows('account_login_'));

        // The encoded path is the same sign-in: one row, one handler.
        $browser = $this->client->getKernelBrowser();
        $now = self::now();
        $body = json_encode(['email' => 'carla@example.org', 'password' => self::CUSTOMER_PASSWORD, 'hp' => ''] + self::forge($now, $now, 'account-login'), \JSON_THROW_ON_ERROR);
        $browser->request('POST', 'https://localhost/api/%63ustomer/login', server: ['HTTP_ACCEPT' => 'application/json', 'HTTPS' => 'on', 'HTTP_ORIGIN' => self::SITE, 'CONTENT_TYPE' => 'application/json'], content: $body);
        self::assertSame(200, $browser->getResponse()->getStatusCode());
        self::assertSame(1, self::sessions('customer_session'));

        // A read carries no origin check: the answer is the same with a foreign Origin header.
        $plain = $this->client->request('GET', '/api/customer/session');
        $foreign = $this->client->request('GET', '/api/customer/session', ['headers' => ['Origin' => 'https://evil.example']]);
        self::assertSame([$plain->getStatusCode(), $plain->getContent()], [$foreign->getStatusCode(), $foreign->getContent()]);

        foreach ([['GET', '/api/customer/unknown'], ['GET', '/api/customer/login'], ['DELETE', '/api/customer/session'], ['GET', ProbeKernel::ROUTE_CUSTOMER_NO_ACTION], ['GET', '/api/customer%2Fsession']] as [$method, $path]) {
            $browser->request($method, 'https://localhost' . $path, server: ['HTTP_ACCEPT' => 'application/json', 'HTTPS' => 'on', 'HTTP_ORIGIN' => self::SITE, 'CONTENT_TYPE' => 'application/json'], content: '{}');
            self::assertGreaterThanOrEqual(400, $browser->getResponse()->getStatusCode(), $method . ' ' . $path);
            self::assertStringContainsString('no-store', (string) $browser->getResponse()->headers->get('Cache-Control'), $method . ' ' . $path . ': errors are never stored either.');
        }
    }

    public function testWithTheModuleOffEveryPathIs404BeforeHashingBudgetsOrASession(): void
    {
        self::customerWith('carla@example.org');
        self::assertSame(200, self::customerSignIn($this->client, 'carla@example.org')->getStatusCode());
        $id = $this->cookie('__Host-bx_customer');
        $row = self::sessionRow('customer_session', $id);
        $checks = \count($this->hasher->verified);
        $spent = $this->budgetRows('account_login_');
        $this->customerAreaOff();

        self::assertSame(404, self::customerSignIn($this->client, 'carla@example.org')->getStatusCode());
        self::assertSame(404, $this->client->request('GET', '/api/customer/session')->getStatusCode());
        self::assertSame(404, self::customerSignOut($this->client)->getStatusCode());
        self::assertSame(404, $this->client->request('GET', ProbeKernel::ROUTE_CUSTOMER)->getStatusCode());
        self::assertCount($checks, $this->hasher->verified);
        self::assertSame($spent, $this->budgetRows('account_login_'));
        self::assertSame($row, self::sessionRow('customer_session', $id), 'The session stays stored and unusable (plan 31, section 9).');

        self::customerAreaOn();
        self::assertSame('{"authenticated":true,"displayName":"Carla Customer"}', $this->client->request('GET', '/api/customer/session')->getContent(), 'It works again when switched on and still valid.');
    }

    public function testNoAddressPasswordOrSessionIdReachesALogOrAnErrorBody(): void
    {
        self::customerWith(self::CANARY, firstName: 'Canary-Name-5d1c');
        $records = $errors = '';
        $events = [];
        $ids = [];
        // The handler forgets its records with every request, so each answer is followed by a collection.
        $collect = static function () use (&$records, &$events): void {
            $log = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $log);

            foreach ($log->getRecords() as $record) {
                $records .= $record->message . json_encode([$record->context, $record->extra], \JSON_PARTIAL_OUTPUT_ON_ERROR);
                $events[] = ($record->context['event'] ?? '') . ':' . ($record->context['result'] ?? '');
            }
            $log->clear();
        };

        foreach ([[self::CANARY, 'canary-wrong-password-5d1c'], ['unknown-' . self::CANARY, self::CUSTOMER_PASSWORD], [self::CANARY, self::CUSTOMER_PASSWORD]] as [$email, $password]) {
            $response = self::customerSignIn($this->client, $email, $password);
            $errors .= $response->getStatusCode() >= 400 ? $response->getContent(false) : '';
            $collect();
        }
        $ids[] = $this->cookie('__Host-bx_customer');
        $this->client->request('GET', '/api/customer/session');
        $collect();
        self::db()->executeStatement('UPDATE customer_account SET security_version = 2');
        $this->client->request('GET', '/api/customer/session');
        $collect();
        self::customerSignIn($this->client, self::CANARY);
        $collect();
        $ids[] = $this->cookie('__Host-bx_customer');
        self::customerSignOut($this->client);
        $collect();

        foreach (['canary-customer-5d1c', 'Canary-Name-5d1c', 'canary-wrong-password-5d1c', self::CUSTOMER_PASSWORD, base64_encode(self::CANARY), strrev(self::CANARY), ...$ids] as $needle) {
            self::assertStringNotContainsStringIgnoringCase($needle, $records, 'log');
            self::assertStringNotContainsStringIgnoringCase($needle, $errors, 'error body');
        }

        foreach (['customer_login:failure', 'customer_login:success', 'customer_session_end:revoked', 'customer_logout:success'] as $event) {
            self::assertContains($event, $events);
        }
        self::assertNotContains('login:success', $events, 'No staff record for a customer event.');
        self::assertNotContains('logout:success', $events);
        self::assertNotContains('session_end:revoked', $events);
    }
    public function testACustomerWhomStaffAddedGetsASignInFromTheConsoleAndANewPasswordEndsTheOldSession(): void
    {
        $db = self::getContainer()->get(Connection::class);
        $guest = self::customerWith('granted@example.org', null);
        self::customerWith('binned@example.org', null, 'trash');
        $accounts = static fn (): int => (int) $db->fetchOne('SELECT COUNT(*) FROM customer_account');

        // Nothing is written for an unknown or trashed customer, a weak password, or a production host without the assertion.
        self::assertSame([1, '{"status":"unknown_customer"}'], self::grantAccount('nobody@example.org', self::CUSTOMER_PASSWORD));
        self::assertSame([1, '{"status":"unknown_customer"}'], self::grantAccount('binned@example.org', self::CUSTOMER_PASSWORD));
        self::assertSame([1, '{"status":"invalid_password"}'], self::grantAccount('granted@example.org', 'short'));
        self::assertSame([1, '{"status":"invalid_email"}'], self::grantAccount("granted@example.org\r\nBcc: x@example.org", self::CUSTOMER_PASSWORD));
        self::assertSame([1, '{"status":"production"}'], self::grantAccount('granted@example.org', self::CUSTOMER_PASSWORD, 'prod'));
        self::assertSame(0, $accounts());

        $revision = (int) $db->fetchOne('SELECT revision FROM customer WHERE id = ?', [$guest['customer']]);
        self::assertSame([0, '{"status":"created"}'], self::grantAccount('Granted@Example.org', self::CUSTOMER_PASSWORD, 'prod', true));
        self::assertSame($guest['person'], $db->fetchOne("SELECT person_id FROM customer_account WHERE status = 'active'"));
        self::assertSame($revision + 1, (int) $db->fetchOne('SELECT revision FROM customer WHERE id = ?', [$guest['customer']]), 'A staff write that read the customer without the account loses (R-31-05).');
        self::assertSame(200, self::customerSignIn($this->client, 'granted@example.org')->getStatusCode());
        self::assertSame(['authenticated' => true, 'displayName' => 'Carla Customer'], $this->client->request('GET', '/api/customer/session')->toArray());

        // A name that only staff typed is not shown to the customer until it is shared (R-31-70, R-31-72).
        $db->executeStatement("UPDATE customer_person SET profile_source = 'staff', shared_at = NULL WHERE id = ?", [$guest['person']]);
        self::assertSame(['authenticated' => true, 'displayName' => null], $this->client->request('GET', '/api/customer/session')->toArray());
        self::assertSame(['authenticated' => true, 'displayName' => null], self::customerSignIn($this->client, 'granted@example.org')->toArray());
        $db->executeStatement("UPDATE customer_person SET shared_at = '2031-03-02 10:00:00' WHERE id = ?", [$guest['person']]);
        self::assertSame('Carla Customer', $this->client->request('GET', '/api/customer/session')->toArray()['displayName']);

        // A second run replaces the password of the one account and ends what was signed in with the old one.
        self::assertSame([0, '{"status":"updated"}'], self::grantAccount('granted@example.org', 'another horse battery staple'));
        self::assertSame(1, $accounts());
        self::assertFalse($this->client->request('GET', '/api/customer/session')->toArray()['authenticated']);
        self::assertSame(401, self::customerSignIn($this->client, 'granted@example.org')->getStatusCode());
        self::assertSame(200, self::customerSignIn($this->client, 'granted@example.org', 'another horse battery staple')->getStatusCode());
    }

    /** The command creates credentials: it never accepts an invitation, never undoes a deactivation, and it is logged. */
    public function testTheConsoleLeavesAnAccountThatIsNotActiveAsItIsAndLogsEveryOutcome(): void
    {
        $db = self::getContainer()->get(Connection::class);
        $log = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $log);
        $logged = static function () use ($log): array {
            $records = array_values(array_filter($log->getRecords(), static fn (\Monolog\LogRecord $record): bool => 'customer_account_granted' === ($record->context['event'] ?? null)));
            $log->clear();

            return array_map(static fn (\Monolog\LogRecord $record): array => $record->context, $records);
        };

        // `closed` is a state this version does not know: it is named as unknown, never as one of the two it knows.
        foreach (['invited' => 'invited', 'deactivated' => 'deactivated', 'closed' => 'unknown_state'] as $state => $outcome) {
            $ids = self::customerWith($state . '@example.org', $state);
            $before = $db->fetchAssociative('SELECT * FROM customer_account WHERE id = ?', [$ids['account']]);
            self::assertSame([1, '{"status":"' . $outcome . '"}'], self::grantAccount($state . '@example.org', 'another horse battery staple'));
            self::assertSame($before, $db->fetchAssociative('SELECT * FROM customer_account WHERE id = ?', [$ids['account']]), $state . ': the account is unchanged.');
            self::assertSame([['event' => 'customer_account_granted', 'result' => 'refused', 'outcome' => $outcome, 'accountId' => $ids['account']]], $logged());
            self::assertSame(401, self::customerSignIn($this->client, $state . '@example.org', 'another horse battery staple')->getStatusCode(), $state . ': and nobody signs in with it.');
        }

        $guest = self::customerWith('granted@example.org', null);
        $logged();
        self::assertSame([0, '{"status":"created"}'], self::grantAccount('granted@example.org', self::CUSTOMER_PASSWORD));
        $account = $db->fetchOne('SELECT id FROM customer_account WHERE person_id = ?', [$guest['person']]);
        self::assertSame([['event' => 'customer_account_granted', 'result' => 'success', 'outcome' => 'created', 'accountId' => $account]], $logged());
        self::assertSame([0, '{"status":"updated"}'], self::grantAccount('granted@example.org', 'another horse battery staple'));
        $records = $logged();
        self::assertSame([['event' => 'customer_account_granted', 'result' => 'success', 'outcome' => 'updated', 'accountId' => $account]], $records);
        self::assertStringNotContainsString('granted@', (string) json_encode($records), 'The log names no address.');

        self::assertSame([1, '{"status":"unknown_customer"}'], self::grantAccount('nobody@example.org', self::CUSTOMER_PASSWORD));
        self::assertSame([], $logged(), 'Nothing was found, so there is no account to name.');
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    private function customerAreaOff(): void
    {
        self::customerAreaOn(false);
    }

    private function cookie(string $name): string
    {
        return $this->client->getKernelBrowser()->getCookieJar()->get($name, '/', 'localhost')?->getValue() ?? throw new \LogicException('Missing cookie ' . $name . '.');
    }

    /** The windows of one limiter namespace; the table keys them by a hash, the stored state names them. */
    private function budgetRows(string $prefix): int
    {
        $states = array_map(static fn (mixed $state): string => (string) base64_decode((string) $state, true), self::db()->fetchFirstColumn('SELECT state FROM rate_limit_states'));

        return \count(array_filter($states, static fn (string $state): bool => str_contains($state, ':"' . $prefix)));
    }

}
