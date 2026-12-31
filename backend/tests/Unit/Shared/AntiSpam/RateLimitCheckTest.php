<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\AntiSpam;

use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\AntiSpam\RateLimitCheck;
use App\Core\Shared\Application\AntiSpam\Result;
use App\Tests\Support\BrokenStorage;
use App\Tests\Support\RecordingStorage;
use App\Tests\Support\Submissions;
use Monolog\Handler\TestHandler;
use Monolog\Level;
use Monolog\Logger;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\RateLimiter\Storage\InMemoryStorage;
use Symfony\Component\RateLimiter\Storage\StorageInterface;

#[Group('critical')]
final class RateLimitCheckTest extends TestCase
{
    use Submissions;

    private const string SECRET = 'unit-test-secret-0123456789';

    public function testTheSixthSubmissionOfOneClientIsRateLimitedWithAPositiveRetryAfter(): void
    {
        $startedAt = microtime(true);
        $log = new TestHandler();
        $check = $this->check(new InMemoryStorage(), $log);

        for ($i = 0; $i < 5; ++$i) {
            self::assertNull($check->check(self::submission(self::SECRET, 1_000_000, email: 'v' . $i . '@example.org')));
        }
        $verdict = $check->check(self::submission(self::SECRET, 1_000_000, email: 'v5@example.org'));

        self::assertSame(Result::RateLimited, $verdict?->result);
        self::assertSame('client', $verdict->reason);
        self::assertGreaterThan(0, $verdict->retryAfter);
        // Symfony rounds the retry timestamp up; the request budget remains five per hour.
        self::assertGreaterThanOrEqual(3600 - (int) ceil(microtime(true) - $startedAt), $verdict->retryAfter);
        self::assertLessThanOrEqual(3601, $verdict->retryAfter);
        self::assertNull($check->check(self::submission(self::SECRET, 1_000_000, client: '203.0.113.10', email: 'v6@example.org')));
        self::assertSame([], $log->getRecords());
    }

    public function testTheFourthSubmissionOfOneEmailIsRateLimitedWhateverTheCaseOrClient(): void
    {
        $check = $this->check(new InMemoryStorage());

        foreach (['Visitor@Example.org', 'visitor@example.org', ' VISITOR@EXAMPLE.ORG'] as $i => $email) {
            self::assertNull($check->check(self::submission(self::SECRET, 1_000_000, client: '203.0.113.' . ($i + 1), email: $email)));
        }
        $verdict = $check->check(self::submission(self::SECRET, 1_000_000, client: '203.0.113.9', email: 'visitor@example.org'));

        self::assertSame(Result::RateLimited, $verdict?->result);
        self::assertSame('email', $verdict->reason);
        self::assertNull($check->check(self::submission(self::SECRET, 1_000_000, client: '203.0.113.9', email: 'other@example.org')));
    }

    public function testAddressesOfOneIpv6NetworkShareTheClientBudget(): void
    {
        $log = new TestHandler();
        $check = $this->check(new InMemoryStorage(), $log);

        for ($i = 0; $i < 5; ++$i) {
            self::assertNull($check->check(self::submission(self::SECRET, 1_000_000, client: '2001:db8:1:2:' . dechex($i + 1) . '::' . dechex($i), email: 'v' . $i . '@example.org')));
        }

        self::assertSame(Result::RateLimited, $check->check(self::submission(self::SECRET, 1_000_000, client: '2001:db8:1:2:ffff::1', email: 'v9@example.org'))?->result);
        self::assertNull($check->check(self::submission(self::SECRET, 1_000_000, client: '2001:db8:1:3::1', email: 'v8@example.org')));
    }

    public function testTheLimiterStateKeysOnHmacsNeverOnTheAddressOrTheEmail(): void
    {
        $storage = new RecordingStorage();
        $this->check($storage)->check(self::submission(self::SECRET, 1_000_000, client: '203.0.113.9', email: 'Visitor@Example.org'));
        $ids = implode(' ', $storage->ids);

        self::assertCount(2, $storage->ids);
        self::assertStringNotContainsString('203.0.113.9', $ids);
        self::assertStringNotContainsStringIgnoringCase('example', $ids);
        self::assertStringContainsString(new ClientKey(self::SECRET)->hash('203.0.113.9'), $ids);
        self::assertStringContainsString(new ClientKey(self::SECRET)->emailKey('visitor@example.org'), $ids);
    }

    #[DataProvider('brokenModes')]
    public function testAnUnusableStorageFailsOpenWithOneWarningWithoutAddressOrEmail(string $mode): void
    {
        $log = new TestHandler();
        $check = $this->check(new BrokenStorage($mode), $log);

        self::assertNull($check->check(self::submission(self::SECRET, 1_000_000, client: '203.0.113.77', email: 'canary-open@example.invalid')));
        self::assertNull($check->check(self::submission(self::SECRET, 1_000_000, client: '203.0.113.77', email: 'canary-open@example.invalid')));

        $records = $log->getRecords();
        self::assertCount(2, $records);
        self::assertSame(Level::Warning, $records[0]->level);
        self::assertSame('contact_submission', $records[0]->context['event']);
        self::assertSame('store_unavailable', $records[0]->context['result']);
        $logged = json_encode(array_map(static fn (\Monolog\LogRecord $record): array => [$record->message, $record->context], $records), \JSON_THROW_ON_ERROR);
        self::assertStringNotContainsString('203.0.113.77', $logged);
        self::assertStringNotContainsString('canary-open', $logged);
    }

    /** @return iterable<string, array{string}> */
    public static function brokenModes(): iterable
    {
        yield 'reads fail' => [BrokenStorage::READS];

        yield 'writes fail' => [BrokenStorage::WRITES];
    }

    private function check(StorageInterface $storage, ?TestHandler $log = null): RateLimitCheck
    {
        return new RateLimitCheck(
            new RateLimiterFactory(['id' => 'contact_ip', 'policy' => 'sliding_window', 'limit' => 5, 'interval' => '1 hour'], $storage),
            new RateLimiterFactory(['id' => 'contact_email', 'policy' => 'sliding_window', 'limit' => 3, 'interval' => '1 hour'], $storage),
            new ClientKey(self::SECRET),
            new Logger('abuse', [$log ?? new TestHandler()]),
        );
    }
}
