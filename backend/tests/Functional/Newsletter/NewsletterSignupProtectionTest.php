<?php

declare(strict_types=1);

namespace App\Tests\Functional\Newsletter;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Newsletter\Application\ImportSubscribers;
use App\Core\Newsletter\Application\NewsletterBudgets;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use App\Tests\Support\NewsletterSignups;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;
use Symfony\Component\RateLimiter\Storage\StorageInterface;

#[Group('critical')]
final class NewsletterSignupProtectionTest extends ApiTestCase
{
    use NewsletterSignups, StaffAccounts {
        NewsletterSignups::db insteadof StaffAccounts;
    }

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testReadDoesNotReserveAndRefusalsBelongToTheCurrentWindowOnly(): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        self::signInAs($client, self::staff('admin@example.org'));
        $read = static fn (): array => $client->request('GET', '/api/admin/newsletter/signup-protection')->toArray();
        $empty = ['resetsAt' => null, 'mails' => ['used' => 0, 'limit' => 100], 'refused' => 0, 'waiting' => ['limit' => 600, 'rows' => 0], 'publicWaiting' => ['rows' => 0, 'limit' => 300]];
        self::assertSame($empty, $read());
        $answer = null;

        for ($i = 1; $i <= 2; ++$i) {
            $response = $this->signup($client, $this->signupPayload("canary{$i}@example.org", now: $clock->now()->getTimestamp()), '198.51.100.' . $i);
            $answer = [$response->getStatusCode(), $response->getContent(false)];
        }
        $budgets = self::getContainer()->get(NewsletterBudgets::class);
        self::assertSame(['used' => 2, 'limit' => 100], $read()['mails']);
        self::assertSame(['used' => 2, 'limit' => 100], $read()['mails'], 'Reads spend nothing.');

        for ($i = 2; $i < 100; ++$i) {
            self::assertTrue($budgets->admitMail());
        }
        $response = $this->signup($client, $this->signupPayload('refused@example.org', now: $clock->now()->getTimestamp()), '198.51.100.3');
        self::assertSame([202, '{"status":"accepted"}'], $answer);
        self::assertSame($answer, [$response->getStatusCode(), $response->getContent(false)]);
        self::assertSame([2, 2], [\count($this->subscribers()), $this->mails()]);
        self::assertSame(array_replace($empty, ['resetsAt' => '2031-03-04T11:00:00+00:00', 'mails' => ['used' => 100, 'limit' => 100], 'refused' => 1]), $read());
        $response = $client->request('GET', '/api/admin/newsletter/signup-protection');
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
        self::assertStringNotContainsString('@', $response->getContent());

        $clock->advance(3600);
        self::assertSame($empty, $read(), 'An expired window is empty even before another sign-up.');
        $this->signup($client, $this->signupPayload('next@example.org', now: $clock->now()->getTimestamp()), '198.51.100.4');
        self::assertSame(array_replace($empty, ['resetsAt' => '2031-03-04T12:00:00+00:00', 'mails' => ['used' => 1, 'limit' => 100]]), $read());

        MailWorker::settings(self::getContainer(), 25);
        $report = self::getContainer()->get(ImportSubscribers::class)("email\n" . implode("\n", array_map(static fn (int $i): string => "import{$i}@example.org", range(1, 15))), false, '', 'admin');
        self::assertGreaterThan(0, $report['waiting']);
        self::assertSame(['limit' => 600, 'rows' => $report['waiting']], $read()['waiting']);
    }

    public function testRepeatedWaitingSignupsSpendOnlyClientAndAddressLimitsAndReportTheRealBacklog(): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        MailWorker::settings(self::getContainer(), 25);
        self::signInAs($client, self::staff('waiting-admin@example.org'));
        $budgets = self::getContainer()->get(NewsletterBudgets::class);

        for ($i = 1; $i <= 6; ++$i) {
            $this->signup($client, $this->signupPayload("waiting{$i}@example.org", now: $clock->now()->getTimestamp(), name: 'Waiting Name Canary d9a3'), '198.51.100.' . $i);
        }
        self::assertSame('Waiting Name Canary d9a3', self::db()->fetchOne("SELECT name FROM newsletter_subscriber WHERE email = 'waiting6@example.org'"));
        $payload = $this->signupPayload('waiting6@example.org', now: $clock->now()->getTimestamp(), name: 'Uninvited Replacement');
        $response = $this->signup($client, $payload, '198.51.100.7');
        self::assertSame([202, '{"status":"accepted"}'], [$response->getStatusCode(), $response->getContent(false)]);
        $logs = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(\Monolog\Handler\TestHandler::class, $logs);
        $records = array_values(array_filter($logs->getRecords(), static fn (\Monolog\LogRecord $record): bool => 'newsletter_submission' === ($record->context['event'] ?? null)));
        self::assertSame('waiting', $records[0]->context['result'] ?? null);
        self::assertStringNotContainsString('refused', $records[0]->message);
        self::assertStringNotContainsString('waiting6@example.org', json_encode($records[0]->toArray(), \JSON_THROW_ON_ERROR));
        self::assertFalse(str_contains(json_encode(array_map(static fn (\Monolog\LogRecord $record): array => $record->toArray(), $logs->getRecords()), \JSON_THROW_ON_ERROR), 'Waiting Name Canary d9a3'), 'Waiting subscriber data must stay private.');
        self::assertSame(['used' => 6, 'limit' => 100], $budgets->signupProtection()['mails']);

        for ($i = 6; $i < 100; ++$i) {
            self::assertTrue($budgets->admitMail());
        }
        $this->signup($client, $payload, '198.51.100.8');
        $this->signup($client, $payload, '198.51.100.9'); // Fourth request: the existing address limit still applies.
        $numbers = $client->request('GET', '/api/admin/newsletter/signup-protection')->toArray();
        self::assertSame(['rows' => 1, 'limit' => 300], $numbers['publicWaiting']);
        self::assertSame(0, $numbers['waiting']['rows'], 'Imports and public form rows are distinct.');
        self::assertSame(0, $numbers['refused']);
        self::assertSame([6, 5], [\count($this->subscribers()), $this->mails()]);
        self::assertSame('Waiting Name Canary d9a3', self::db()->fetchOne("SELECT name FROM newsletter_subscriber WHERE email = 'waiting6@example.org'"));

        $clock->advance(3601);
        $this->signup($client, $this->signupPayload('waiting6@example.org', now: $clock->now()->getTimestamp()), '198.51.100.10');
        self::assertSame(6, $this->mails(), 'When capacity returns the waiting address receives its confirmation.');
        self::assertSame(['used' => 1, 'limit' => 100], $budgets->signupProtection()['mails']);
        $token = $this->confirmationToken('waiting6@example.org');
        $response = $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => $token]]);
        self::assertSame([204, ''], [$response->getStatusCode(), $response->getContent(false)]);
        $subscriber = self::db()->fetchAssociative("SELECT status, name FROM newsletter_subscriber WHERE email = 'waiting6@example.org'");
        self::assertIsArray($subscriber);
        self::assertSame(['confirmed', 'Waiting Name Canary d9a3'], array_values($subscriber));
        $channels = self::db()->fetchAllAssociative('SELECT payload FROM mail_intent');
        $channels[] = self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent');
        self::assertFalse(str_contains(json_encode($channels, \JSON_THROW_ON_ERROR), 'Waiting Name Canary d9a3'), 'Names belong only to the subscriber record.');
    }

    public function testAnUnavailableStoreReturns503AndCounterFailuresUseTheSameGuard(): void
    {
        $client = $this->signupClient();
        self::signInAs($client, self::staff('admin@example.org'));
        $storage = self::createStub(StorageInterface::class);
        $storage->method('fetch')->willThrowException(new \RuntimeException('private-store-canary'));
        $cap = ['limit' => 100, 'interval' => 3600];
        $config = ['client' => $cap, 'email' => $cap, 'mails' => $cap, 'waiting' => $cap, 'test' => $cap, 'test_site' => $cap, 'redeem' => $cap];
        $budgets = new NewsletterBudgets($storage, new LockFactory(new InMemoryStore()), new ClientKey('unit-test-secret-0123456789'), new MutableClock(), new NullLogger(), $config);
        self::getContainer()->set(NewsletterBudgets::class, $budgets);
        $response = $client->request('GET', '/api/admin/newsletter/signup-protection');
        self::assertSame(503, $response->getStatusCode());
        self::assertStringNotContainsString('private-store-canary', $response->getContent(false));

        try {
            $budgets->refuseSignup();
            self::fail('The counter must fail closed.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::StoreUnavailable, $error->reason);
        }
    }
}
