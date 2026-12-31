<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use ApiPlatform\Metadata\Get;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Presentation\Api\Health;
use App\Core\Shared\Presentation\Api\HealthProvider;
use App\Core\Shared\Presentation\Api\PublicOrigin;
use App\Tests\Support\FixedAntiSpamSettings;
use App\Tests\Support\FixedClock;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Result;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\AbstractLogger;
use Psr\Log\NullLogger;
use Symfony\Component\HttpFoundation\Request;

#[Group('critical')]
final class HealthProviderTest extends TestCase
{
    public function testInvalidPublicOriginFailsReadinessWithoutDisclosingTheValue(): void
    {
        $request = new Request();
        $connection = self::createStub(Connection::class);
        $connection->method('fetchOne')->willReturn(false);
        $connection->method('executeQuery')->willReturn(self::createStub(Result::class));
        $health = new HealthProvider(new FixedClock(), 3600, 'media', 180, new PublicOrigin('https://canary/'), $connection, new NullLogger(), $this->queue(0), new FixedAntiSpamSettings(), 'dev', 'dev')->provide(new Get(), [], ['request' => $request]);

        self::assertSame(503, $request->attributes->get('_api_response_status'));
        self::assertSame(Health::FAILED, $health->status);
        self::assertSame(Health::OK, $health->database);
        self::assertSame('APP_PUBLIC_BASE_URL', $health->configurationError);
        self::assertStringNotContainsString('canary', json_encode($health, \JSON_THROW_ON_ERROR));
    }

    public function testReachableDatabaseReportsConfiguredVersionAndCommit(): void
    {
        $result = self::createStub(Result::class);
        $result->method('fetchOne')->willReturn(1);
        $connection = self::createStub(Connection::class);
        $connection->method('fetchOne')->willReturn(false);
        $connection->method('executeQuery')->willReturn($result);

        $health = new HealthProvider(new FixedClock(), 3600, 'media', 180, new PublicOrigin('https://a'), $connection, new NullLogger(), $this->queue(0), new FixedAntiSpamSettings(), '0.1.0', '012345abcdef')->provide(new Get());

        self::assertSame(Health::OK, $health->status);
        self::assertSame('0.1.0', $health->version);
        self::assertSame('012345abcdef', $health->commit);
        self::assertSame(Health::OK, $health->database);
        self::assertSame(Health::OK, $health->queue);
    }

    public function testDevReportsTheGitHeadOfTheMountedCheckoutAndProdKeepsTheBuildCommit(): void
    {
        $sha = str_repeat('ab', 20);
        $root = sys_get_temp_dir() . '/health-git-' . bin2hex(random_bytes(4));
        mkdir($root . '/.git/refs/heads', 0o777, true);
        file_put_contents($root . '/.git/HEAD', "ref: refs/heads/main\n");
        file_put_contents($root . '/.git/refs/heads/main', $sha . "\n");
        $result = self::createStub(Result::class);
        $result->method('fetchOne')->willReturn(1);
        $connection = self::createStub(Connection::class);
        $connection->method('fetchOne')->willReturn(false);
        $connection->method('executeQuery')->willReturn($result);
        $make = static fn (string $environment, string $commit, string $dir): string => new HealthProvider(new FixedClock(), 3600, 'media', 180, new PublicOrigin('https://a'), $connection, new NullLogger(), self::createStub(QueueBacklog::class), new FixedAntiSpamSettings(), 'dev', $commit, $environment, $dir)->provide(new Get())->commit;

        try {
            self::assertSame(substr($sha, 0, 12), $make('dev', 'dev', $root));
            self::assertSame('dev', $make('dev', 'dev', sys_get_temp_dir() . '/health-no-git-' . bin2hex(random_bytes(4))));
            self::assertSame('012345abcdef', $make('prod', '012345abcdef', $root));
            self::assertSame('dev', $make('prod', 'dev', $root));
        } finally {
            @unlink($root . '/.git/refs/heads/main');
            @unlink($root . '/.git/HEAD');
            @rmdir($root . '/.git/refs/heads');
            @rmdir($root . '/.git/refs');
            @rmdir($root . '/.git');
            @rmdir($root);
        }
    }

    public function testAQueueAtItsBudgetIsDegradedWhileTheStatusStaysOk(): void
    {
        $result = self::createStub(Result::class);
        $result->method('fetchOne')->willReturn(1);
        $connection = self::createStub(Connection::class);
        $connection->method('fetchOne')->willReturn(false);
        $connection->method('executeQuery')->willReturn($result);
        $request = new Request();

        $below = new HealthProvider(new FixedClock(), 3600, 'media', 180, new PublicOrigin('https://a'), $connection, new NullLogger(), $this->queue(2), new FixedAntiSpamSettings(queueMax: 3), 'dev', 'dev')->provide(new Get(), [], ['request' => $request]);
        $at = new HealthProvider(new FixedClock(), 3600, 'media', 180, new PublicOrigin('https://a'), $connection, new NullLogger(), $this->queue(3), new FixedAntiSpamSettings(queueMax: 3), 'dev', 'dev')->provide(new Get(), [], ['request' => $request]);

        self::assertSame([Health::OK, Health::OK], [$below->status, $below->queue]);
        self::assertSame([Health::OK, Health::DEGRADED], [$at->status, $at->queue]);
        self::assertNull($request->attributes->get('_api_response_status'));
    }

    public function testAnUnreadableBacklogIsDegradedAndLoggedByClassOnly(): void
    {
        $result = self::createStub(Result::class);
        $result->method('fetchOne')->willReturn(1);
        $connection = self::createStub(Connection::class);
        $connection->method('fetchOne')->willReturn(false);
        $connection->method('executeQuery')->willReturn($result);
        $queue = self::createStub(QueueBacklog::class);
        $queue->method('queued')->willThrowException(new \LogicException('canary-detail'));
        $logger = $this->logger();

        $health = new HealthProvider(new FixedClock(), 3600, 'media', 180, new PublicOrigin('https://a'), $connection, $logger, $queue, new FixedAntiSpamSettings(), 'dev', 'dev')->provide(new Get());

        self::assertSame([Health::OK, Health::DEGRADED], [$health->status, $health->queue]);
        self::assertCount(1, $logger->lines);
        self::assertStringContainsString(\LogicException::class, $logger->lines[0]);
        self::assertStringNotContainsString('canary-detail', $logger->lines[0]);
    }

    public function testMailQueueUsesTheNameAndLeaseFromTheTransport(): void
    {
        $clock = new FixedClock();
        $connection = self::createMock(Connection::class);
        $connection->method('executeQuery')->willReturn(self::createStub(Result::class));
        $connection->expects(self::once())->method('fetchOne')
            ->with(self::anything(), ['outbound', $clock->now()->modify('-5 minutes'), $clock->now()->modify('-600 seconds')])
            ->willReturn(1);
        $health = new HealthProvider($clock, 3600, 'media', 180, new PublicOrigin('https://a'), $connection, new NullLogger(), $this->queue(0), new FixedAntiSpamSettings(), 'dev', 'dev', mailDsn: 'doctrine://default?queue_name=out%62ound&redeliver_timeout=600')->provide(new Get());

        self::assertSame(Health::DEGRADED, $health->queue);
        self::assertSame(Health::OK, $health->status);
        self::assertStringNotContainsString('outbound', json_encode($health, \JSON_THROW_ON_ERROR));
    }

    public function testOnlyMailUsesTheConfiguredTable(): void
    {
        $queries = [];
        $connection = self::createStub(Connection::class);
        $connection->method('executeQuery')->willReturn(self::createStub(Result::class));
        $connection->method('fetchOne')->willReturnCallback(static function (string $sql) use (&$queries): bool {
            $queries[] = $sql;

            return false;
        });
        $health = new HealthProvider(new FixedClock(), 3600, 'media', 180, new PublicOrigin('https://a'), $connection, new NullLogger(), $this->queue(0), new FixedAntiSpamSettings(), 'dev', 'dev', mailDsn: 'doctrine://default?table_name=mail%5Fjobs')->provide(new Get());

        self::assertSame(Health::OK, $health->queue);
        self::assertCount(2, $queries);
        self::assertStringContainsString(' FROM mail_jobs WHERE ', $queries[0]);
        self::assertStringContainsString(' FROM messenger_messages WHERE ', $queries[1]);
        self::assertStringNotContainsString('mail_jobs', json_encode($health, \JSON_THROW_ON_ERROR));
    }

    public function testInvalidMailTableDegradesBeforeQuerying(): void
    {
        $connection = self::createMock(Connection::class);
        $connection->method('executeQuery')->willReturn(self::createStub(Result::class));
        $connection->expects(self::never())->method('fetchOne');
        $health = new HealthProvider(new FixedClock(), 3600, 'media', 180, new PublicOrigin('https://a'), $connection, new NullLogger(), $this->queue(0), new FixedAntiSpamSettings(), 'dev', 'dev', mailDsn: 'doctrine://default?table_name=jobs%20WHERE%201%3D0')->provide(new Get());

        self::assertSame(Health::DEGRADED, $health->queue);
    }

    public function testAnUnreadableMediaQueueDegradesWithoutExposingTheError(): void
    {
        $connection = self::createStub(Connection::class);
        $connection->method('executeQuery')->willReturn(self::createStub(Result::class));
        $connection->method('fetchOne')->willReturn(false, self::throwException(new \RuntimeException('media-canary')));
        $logger = $this->logger();
        $health = new HealthProvider(new FixedClock(), 3600, 'media', 180, new PublicOrigin('https://a'), $connection, $logger, $this->queue(0), new FixedAntiSpamSettings(), 'dev', 'dev')->provide(new Get());

        self::assertSame([Health::OK, Health::DEGRADED], [$health->status, $health->queue]);
        self::assertCount(1, $logger->lines);
        self::assertStringNotContainsString('media-canary', json_encode([$health, $logger->lines], \JSON_THROW_ON_ERROR));
    }

    public function testUnreachableDatabaseIsReportedWithoutDetailsAndWith503(): void
    {
        $connection = self::createStub(Connection::class);
        $connection->method('executeQuery')->willThrowException(new \RuntimeException('SQLSTATE secret-host'));
        $request = new Request();
        $logger = $this->logger();

        $health = new HealthProvider(new FixedClock(), 3600, 'media', 180, new PublicOrigin('https://a'), $connection, $logger, $this->queue(0), new FixedAntiSpamSettings(), 'dev', 'dev')->provide(new Get(), [], ['request' => $request]);

        self::assertSame(Health::FAILED, $health->database);
        self::assertSame(Health::FAILED, $health->status);
        self::assertSame(Health::DEGRADED, $health->queue);
        self::assertSame(503, $request->attributes->get('_api_response_status'));
        self::assertStringNotContainsString('secret-host', json_encode($health, \JSON_THROW_ON_ERROR));
        // Log canary: the failure is logged by class only, the driver message never reaches the log.
        self::assertCount(1, $logger->lines);
        self::assertStringContainsString(\RuntimeException::class, $logger->lines[0]);
        self::assertStringNotContainsString('secret-host', $logger->lines[0]);
    }

    private function queue(int $queued): QueueBacklog
    {
        return new readonly class($queued) implements QueueBacklog {
            public function __construct(private int $queued)
            {
            }

            public function queued(): int
            {
                return $this->queued;
            }
        };
    }

    /** @return AbstractLogger&object{lines: list<string>} */
    private function logger(): AbstractLogger
    {
        return new class() extends AbstractLogger {
            /** @var list<string> */
            public array $lines = [];

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                $this->lines[] = $message . ' ' . json_encode($context, \JSON_THROW_ON_ERROR);
            }
        };
    }
}
