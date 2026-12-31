<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Infrastructure\RateLimit\DbalLimiterStorage;
use App\Tests\Support\BrokenStorage;
use App\Tests\Support\MutableClock;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Sign-in limits (R-95-12, R-32-10, R-95-15, R-95-62): per account and client, per account from any client, in total,
 * the backoff on the application clock, and fail closed when the limiter store is down.
 */
#[Group('critical')]
final class LoginBudgetTest extends ApiTestCase
{
    use StaffAccounts;

    private const string ORIGIN = 'http://localhost';

    private const string RATE_LIMITED = '{"type":"about:blank","title":"Too Many Requests","status":429,"detail":"Too many requests. Please try again later.","code":"rate_limited"}';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{string}> */
    public static function addresses(): iterable
    {
        yield 'known account' => ['anna@example.org'];

        yield 'unknown account' => ['nobody@example.org'];
    }

    #[DataProvider('addresses')]
    public function testTheSixthWrongSignInWithinAMinuteFromOneClientIs429(string $email): void
    {
        $client = $this->https();
        $clock = $this->controlledClock($client);
        self::staff('anna@example.org');

        for ($i = 1; $i <= 5; ++$i) {
            self::assertSame(401, $this->login($client, $email, 'wrong password ' . $i)->getStatusCode());
            $clock->advance(10);
        }
        $response = $this->login($client, ' ' . strtoupper($email), self::PASSWORD);

        self::assertSame(429, $response->getStatusCode(), 'The address is normalized, and the right password does not pass either.');
        self::assertSame(self::RATE_LIMITED, $response->getContent(false));
        self::assertSame('10', $response->getHeaders(false)['retry-after'][0], 'The minute started 50 seconds ago.');
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false));
        self::assertSame(401, $this->login($client, $email, 'wrong', '198.51.100.20')->getStatusCode(), 'Another client still reaches the password check.');

        $clock->advance(9);
        self::assertSame('1', $this->login($client, $email, 'wrong')->getHeaders(false)['retry-after'][0]);
        $clock->advance(1);
        self::assertSame(401, $this->login($client, $email, 'wrong')->getStatusCode(), 'The next minute admits the client again.');
    }

    #[DataProvider('addresses')]
    public function testTwentyFailuresFromChangingClientsBlockTheAccountButNoOtherAccount(string $email): void
    {
        $client = $this->https();
        self::staff('anna@example.org');
        self::staff('bert@example.org');

        for ($i = 1; $i <= 20; ++$i) {
            self::assertSame(401, $this->login($client, $email, 'wrong', '203.0.113.' . $i)->getStatusCode());
        }

        $blocked = $this->login($client, $email, self::PASSWORD, '203.0.113.21');
        self::assertSame(429, $blocked->getStatusCode());
        self::assertSame(self::RATE_LIMITED, $blocked->getContent(false));
        self::assertSame('60', $blocked->getHeaders(false)['retry-after'][0], 'First step of the backoff: one minute.');
        self::assertSame(401, $this->login($client, 'bert@example.org', 'wrong', '203.0.113.1')->getStatusCode());
        self::assertSame(200, $this->login($client, 'bert@example.org', self::PASSWORD, '203.0.113.2')->getStatusCode());
    }

    public function testTheGlobalBudgetStopsFailuresAcrossAccountsAndClients(): void
    {
        $client = $this->https();
        $budgets = self::getContainer()->getParameter('app.login.budgets');
        self::assertIsArray($budgets);
        $budget = $budgets['global']['limit'];
        self::assertIsInt($budget);

        for ($i = 1; $i <= $budget; ++$i) {
            self::assertSame(401, $this->login($client, 'user' . $i . '@example.org', 'wrong', '192.0.2.' . $i)->getStatusCode());
        }

        $response = $this->login($client, 'someone-else@example.org', 'wrong', '198.51.100.99');
        self::assertSame(429, $response->getStatusCode());
        self::assertSame(self::RATE_LIMITED, $response->getContent(false));
        self::assertSame('3600', $response->getHeaders(false)['retry-after'][0]);
        self::assertSame(429, $this->login($client, 'user1@example.org', self::PASSWORD, '198.51.100.98')->getStatusCode(), 'Until the hour has passed no attempt reaches the password check.');
    }

    public function testTheAccountBackoffReturnsEveryFibonacciStepInRetryAfter(): void
    {
        $client = $this->https();
        $clock = $this->controlledClock($client);

        foreach ([60, 120, 180, 300, 480, 780, 1260, 2040, 3300, 3600, 3600] as $seconds) {
            // Fresh hourly budgets, but less than a day without a failure: the account keeps its backoff step.
            $clock->advance(3600);

            for ($i = 1; $i <= 20; ++$i) {
                self::assertSame(401, $this->login($client, 'synthetic@example.invalid', 'wrong', '203.0.113.' . $i)->getStatusCode());
            }

            $response = $this->login($client, 'synthetic@example.invalid', 'wrong', '203.0.113.21');
            self::assertSame(429, $response->getStatusCode());
            self::assertSame((string) $seconds, $response->getHeaders(false)['retry-after'][0]);
            self::assertSame(self::RATE_LIMITED, $response->getContent(false));
            self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false));
            $clock->advance($seconds);
        }

        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
    }

    public function testASuccessResetsNoCounterAndTheOwnerIsBackAfterTheBackoffStep(): void
    {
        $client = $this->https();
        $clock = $this->controlledClock($client);
        self::staff('anna@example.org');
        $attacker = '203.0.113.200';

        for ($i = 1; $i <= 5; ++$i) {
            $this->login($client, 'anna@example.org', 'wrong', $attacker);
        }
        self::assertSame(200, $this->login($client, 'anna@example.org', self::PASSWORD, '198.51.100.1')->getStatusCode());
        self::assertSame(429, $this->login($client, 'anna@example.org', 'wrong', $attacker)->getStatusCode(), 'The owner\'s success left the attacker client blocked.');

        for ($i = 1; $i <= 15; ++$i) {
            self::assertSame(401, $this->login($client, 'anna@example.org', 'wrong', '203.0.113.' . $i)->getStatusCode());
        }
        self::assertSame(429, $this->login($client, 'anna@example.org', self::PASSWORD, '198.51.100.1')->getStatusCode(), 'The success did not reset the account budget: 5 + 15 failures.');

        $clock->advance(61);
        self::assertSame(200, $this->login($client, 'anna@example.org', self::PASSWORD, '198.51.100.1')->getStatusCode(), 'No permanent lock.');
    }

    public function testABrokenLimiterStoreClosesTheDoorBeforeThePasswordCheck(): void
    {
        $client = $this->https();
        $hasher = new SpyPasswordHasher();
        self::getContainer()->set(PasswordHasher::class, $hasher);
        self::staff('anna@example.org');
        self::getContainer()->set(DbalLimiterStorage::class, new BrokenStorage(BrokenStorage::READS));

        $response = $this->login($client, 'anna@example.org', self::PASSWORD);

        self::assertSame(503, $response->getStatusCode());
        self::assertSame('{"type":"about:blank","title":"Service Unavailable","status":503,"detail":"An internal error occurred. Please try again later.","code":"store_unavailable"}', $response->getContent(false));
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
        self::assertSame([], $hasher->verified, 'No password was checked.');
    }

    public function testKeysAreHashesAndTheEventNamesNoAddress(): void
    {
        $client = $this->https();
        $email = 'canary-9b1c@example.org';
        $ip = '198.51.100.123';

        for ($i = 1; $i <= 6; ++$i) {
            $this->login($client, $email, 'wrong', $ip);
        }

        $rows = self::db()->fetchAllAssociative('SELECT id, state FROM rate_limit_states');
        self::assertNotSame([], $rows);
        $stored = implode("\n", array_map(static fn (array $row): string => $row['id'] . ' ' . base64_decode((string) $row['state'], true), $rows));
        $keys = self::getContainer()->get(ClientKey::class);
        self::assertStringContainsString($keys->emailKey($email), $stored);
        self::assertStringContainsString($keys->hash($ip), $stored);

        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $events = array_values(array_filter($handler->getRecords(), static fn (\Monolog\LogRecord $record): bool => 'login_budget_exceeded' === ($record->context['event'] ?? null)));
        self::assertCount(1, $events);
        self::assertSame('security', $events[0]->channel);
        self::assertSame('account_client', $events[0]->context['budget']);
        $logged = json_encode($events[0]->context, \JSON_THROW_ON_ERROR);

        foreach ([$email, 'canary-9b1c', $ip] as $raw) {
            self::assertStringNotContainsString($raw, $stored);
            self::assertStringNotContainsString($raw, $logged);
        }
    }

    /** The application clock, moved by the test; the kernel keeps it across requests. */
    private function controlledClock(Client $client): MutableClock
    {
        $client->getKernelBrowser()->disableReboot();
        $clock = new MutableClock();
        self::getContainer()->set(Clock::class, $clock);

        return $clock;
    }

    private function https(): Client
    {
        return self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
    }

    private function login(Client $client, string $email, string $password, string $ip = '198.51.100.10'): ResponseInterface
    {
        $now = self::getContainer()->get(Clock::class)->now()->getTimestamp();

        return $client->request('POST', '/api/login', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json', 'REMOTE_ADDR' => $ip], 'json' => self::credentials($email, $password, self::forge($now, $now, 'login'))]);
    }
}
