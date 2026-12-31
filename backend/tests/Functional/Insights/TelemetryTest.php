<?php

declare(strict_types=1);

namespace App\Tests\Functional\Insights;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Tests\Support\FixedClock;
use Doctrine\DBAL\Connection;
use Monolog\Formatter\JsonFormatter;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Cache\Adapter\AdapterInterface;
use Symfony\Component\Cache\Adapter\FilesystemAdapter;
use Symfony\Component\Finder\Finder;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\HttpKernelBrowser;

/**
 * `POST /api/telemetry` on the real kernel (plan 34, R-95-80..86): what counts, what does not (opt-out signals, bots), the
 * refusals before and after the body, the limit, and the canary run: after hits that carry an address, a User-Agent,
 * query strings and an e-mail address in the path, no table, no log line and no cache file holds any of them.
 */
#[Group('critical')]
final class TelemetryTest extends ApiTestCase
{
    private const string DAY = '2031-03-04';

    private const string FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    protected function setUp(): void
    {
        // The pools are files, not rolled back with the database: every test starts without salt, pseudonyms and limiter state.
        foreach (['insights.dedupe', 'cache.rate_limiter'] as $pool) {
            $pool = self::getContainer()->get($pool);
            self::assertInstanceOf(AdapterInterface::class, $pool);
            $pool->clear();
        }
    }

    public function testNewsletterLinksCountOnlyForTheirCleanRoute(): void
    {
        $tokens = new NewsletterTokens(random_bytes(32), 'https://localhost', new FixedClock(), 90);
        $id = 'abcdefab-cdef-4abc-8def-abcdefabcdef';
        $browser = $this->browser();
        $expected = ['views|all' => 3, 'visitors|all' => 1];

        foreach (['confirm' => $tokens->issueConfirmation()['raw'], 'unsubscribe' => $tokens->unsubscribeToken($id), 'preferences' => $tokens->preferencesToken($id)] as $kind => $token) {
            $route = '/en/newsletter/' . $kind;

            foreach (['pageview' => 'page', 'notfound' => 'notfound'] as $event => $metric) {
                self::assertSame(202, $this->send($browser, ['event' => $event, 'path' => $route . '/' . $token])->getStatusCode());
                $expected[$metric . '|' . $route] = 1;
            }
        }

        $encoded = '/en/newsletter%25252Fpreferences/' . $tokens->preferencesToken($id);
        self::assertSame(202, $this->send($browser, ['event' => 'notfound', 'path' => $encoded])->getStatusCode());
        $expected['notfound|/:token'] = 1;
        self::assertEquals($expected, $this->counters());
    }

    public function testVisitsAreAggregatedPerDayWithVisitorsDeduplicatedByDailyPseudonym(): void
    {
        $browser = $this->browser();
        $first = $this->send($browser, ['event' => 'pageview', 'path' => '/en', 'referrer' => 'search.example']);
        $this->send($browser, ['event' => 'pageview', 'path' => '/en/about']);
        $this->send($browser, ['event' => 'pageview', 'path' => '/en'], ['REMOTE_ADDR' => '203.0.113.99']);
        $this->send($browser, ['event' => 'pageview', 'path' => '/en'], ['REMOTE_ADDR' => '198.51.100.4']);
        $this->send($browser, ['event' => 'pageview', 'path' => '/en'], ['HTTP_USER_AGENT' => 'Googlebot/2.1']);
        $this->send($browser, ['event' => 'notfound', 'path' => '/wp-login.php']);

        self::assertSame(202, $first->getStatusCode());
        self::assertSame('', $first->getContent());
        self::assertFalse($first->headers->has('Set-Cookie'));
        self::assertStringContainsString('no-store', (string) $first->headers->get('Cache-Control'));
        self::assertEquals(['views|all' => 4, 'visitors|all' => 2, 'page|/en' => 3, 'page|/en/about' => 1, 'referrer|search.example' => 1, 'notfound|/wp-login.php' => 1], $this->counters());
    }

    public function testGlobalPrivacyControlAndDoNotTrackAreAnsweredAndNotCounted(): void
    {
        $browser = $this->browser();

        foreach ([['HTTP_SEC_GPC' => '1'], ['HTTP_DNT' => '1'], ['HTTP_SEC_GPC' => '1', 'HTTP_DNT' => '1']] as $signals) {
            self::assertSame(202, $this->send($browser, ['event' => 'pageview', 'path' => '/en'], $signals)->getStatusCode());
            self::assertSame(202, $this->send($browser, '{"broken":', $signals)->getStatusCode(), 'The body of an opted-out request is not read.');
        }
        self::assertSame([], $this->counters());

        $this->send($browser, ['event' => 'pageview', 'path' => '/en'], ['HTTP_SEC_GPC' => '0', 'HTTP_DNT' => '0']);
        self::assertEquals(['views|all' => 1, 'visitors|all' => 1, 'page|/en' => 1], $this->counters(), 'Only the value 1 is a signal.');
    }

    public function testRequestsOutsideTheContractAreRefusedAndNothingIsCounted(): void
    {
        $browser = $this->browser();
        $valid = ['event' => 'pageview', 'path' => '/en'];
        $cases = [
            'foreign origin'   => [$valid, ['HTTP_ORIGIN' => 'https://evil.example'], 403],
            'no origin'        => [$valid, ['HTTP_ORIGIN' => ''], 403],
            'text/plain'       => [$valid, ['CONTENT_TYPE' => 'text/plain'], 403],
            'merge-patch type' => [$valid, ['CONTENT_TYPE' => 'application/merge-patch+json'], 415],
            'over 4 KiB'       => [$valid + ['referrer' => str_repeat('a', 5000)], [], 413],
            'not json'         => ['{"event":', [], 400],
            'a list'           => ['["pageview"]', [], 400],
            'unknown field'    => [$valid + ['userId' => 'u-1'], [], 422],
            'query string'     => [['event' => 'pageview', 'path' => '/en?q=1'], [], 422],
            'referrer url'     => [$valid + ['referrer' => 'https://search.example/?q=1'], [], 422],
            'not a site path'  => [['event' => 'pageview', 'path' => '/admin/users'], [], 422],
        ];

        foreach ($cases as $name => [$payload, $server, $status]) {
            $response = $this->send($browser, $payload, $server);
            self::assertSame($status, $response->getStatusCode(), $name);
            self::assertFalse($response->headers->has('Set-Cookie'), $name);
        }
        self::assertSame([], $this->counters());

        $browser->request('GET', '/api/telemetry');
        self::assertSame(405, $browser->getResponse()->getStatusCode());
    }

    public function testTheClientLimitAnswers429WithRetryAfterAndDoesNotCountTheExcess(): void
    {
        $browser = $this->browser();
        $limit = 10;

        for ($i = 0; $i < $limit; ++$i) {
            self::assertSame(202, $this->send($browser, ['event' => 'pageview', 'path' => '/en'])->getStatusCode());
        }
        $response = $this->send($browser, ['event' => 'pageview', 'path' => '/en']);

        self::assertSame(429, $response->getStatusCode());
        self::assertGreaterThan(0, (int) $response->headers->get('Retry-After'));
        self::assertSame($limit, $this->counters()['views|all'] ?? 0);
        self::assertSame(202, $this->send($browser, ['event' => 'pageview', 'path' => '/en'], ['REMOTE_ADDR' => '198.51.100.4'])->getStatusCode(), 'Another client has its own budget.');
    }

    public function testNoAddressUserAgentQueryStringOrPersonReachesATableTheLogOrTheCache(): void
    {
        $browser = $this->browser();
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $handler->clear();
        $address = '203.0.113.77';
        $agent = 'Mozilla/5.0 formcanary-ua-8d2f Firefox/130.0';
        $answers = [];

        // A counted visit, hits that carry the canaries in the URL, the path and the referrer (refused), and an opt-out.
        $answers[] = $this->send($browser, ['event' => 'pageview', 'path' => '/en/about', 'referrer' => 'search.example'], ['REMOTE_ADDR' => $address, 'HTTP_USER_AGENT' => $agent]);
        $answers[] = $this->send($browser, ['event' => 'pageview', 'path' => '/en/about'], ['REMOTE_ADDR' => $address, 'HTTP_USER_AGENT' => $agent], '/api/telemetry?canary-query-9a1b=1');
        $answers[] = $this->send($browser, ['event' => 'pageview', 'path' => '/en/about?canary-query-9a1b=1'], ['REMOTE_ADDR' => $address, 'HTTP_USER_AGENT' => $agent]);
        $answers[] = $this->send($browser, ['event' => 'pageview', 'path' => '/en', 'referrer' => 'https://search.example/?canary-ref-4c7e'], ['REMOTE_ADDR' => $address, 'HTTP_USER_AGENT' => $agent]);
        $answers[] = $this->send($browser, ['event' => 'pageview', 'path' => '/en'], ['REMOTE_ADDR' => $address, 'HTTP_USER_AGENT' => $agent, 'HTTP_SEC_GPC' => '1']);
        // counted, but without the person in the path
        $answers[] = $this->send($browser, ['event' => 'pageview', 'path' => '/en/profile/canary-person-2b6d%2540example.invalid'], ['REMOTE_ADDR' => $address, 'HTTP_USER_AGENT' => $agent]);
        self::assertEquals(['views|all' => 3, 'visitors|all' => 1, 'page|/en/about' => 2, 'page|/en/profile/:token' => 1, 'referrer|search.example' => 1], $this->counters());

        $connection = self::getContainer()->get(Connection::class);
        $haystack = [];

        // The module's own tables, the limiter state and the queue are excluded from the ORM schema (doctrine.yaml): list all.
        $connection->getConfiguration()->setSchemaAssetsFilter(static fn (): bool => true);

        foreach ($connection->createSchemaManager()->introspectTableNames() as $name) {
            $table = $name->getUnqualifiedName()->getValue();
            $haystack[] = $table . json_encode($connection->fetchAllAssociative('SELECT * FROM ' . $connection->quoteSingleIdentifier($table)));
        }
        $haystack[] = implode("\n", array_map(new JsonFormatter()->format(...), $handler->getRecords()));
        $haystack[] = implode("\n", array_map(static fn (Response $response): string => $response->headers . $response->getContent(), $answers));
        $files = [];

        foreach (['insights.dedupe', 'cache.rate_limiter'] as $pool) {
            $directory = new \ReflectionProperty(FilesystemAdapter::class, 'directory')->getValue(self::getContainer()->get($pool));
            self::assertIsString($directory);
            $files = [...$files, ...Finder::create()->files()->in($directory)];
        }

        foreach ($files as $file) {
            $haystack[] = (string) file_get_contents($file->getPathname());
        }
        $haystack = implode("\n", $haystack);

        self::assertStringContainsString('search.example', $haystack, 'The allowed fields do appear.');
        self::assertNotEmpty($handler->getRecords(), 'The log handler recorded the run, so its silence means something.');

        foreach ([$address, '203.0.113.', 'formcanary-ua', 'Firefox', 'canary-query', 'canary-ref', 'canary-person', bin2hex((string) inet_pton($address)), base64_encode($address), base64_encode('formcanary-ua'), strrev($address), strrev('formcanary-ua')] as $canary) {
            self::assertStringNotContainsString($canary, $haystack, $canary);
        }
        self::assertSame(0, (int) $connection->fetchOne('SELECT COUNT(*) FROM rate_limit_states'), 'The limiter state is in the cache pool, not in the database.');
        self::assertSame(0, (int) $connection->fetchOne('SELECT COUNT(*) FROM messenger_messages'));
        self::assertNotEmpty($files, 'The pseudonyms and the salt are in the cache pool.');
    }

    /**
     * @param array<string, mixed>|string $payload
     * @param array<string, string>       $server
     */
    private function send(HttpKernelBrowser $browser, array|string $payload, array $server = [], string $uri = '/api/telemetry'): Response
    {
        $browser->request('POST', $uri, server: $server + ['REMOTE_ADDR' => '203.0.113.10', 'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'HTTP_ORIGIN' => 'http://localhost', 'HTTP_USER_AGENT' => self::FIREFOX], content: \is_string($payload) ? $payload : json_encode($payload, \JSON_THROW_ON_ERROR));

        return $browser->getResponse();
    }

    private function browser(): \Symfony\Bundle\FrameworkBundle\KernelBrowser
    {
        $browser = self::createClient()->getKernelBrowser();
        $browser->disableReboot();

        return $browser;
    }

    /** @return array<string, int> `metric|bucket` => hits */
    private function counters(): array
    {
        $counters = [];

        foreach (self::getContainer()->get(Connection::class)->fetchAllAssociative('SELECT metric, bucket, hits FROM insights_daily WHERE day = ?', [self::DAY]) as $row) {
            $counters[$row['metric'] . '|' . $row['bucket']] = (int) $row['hits'];
        }

        return $counters;
    }
}
