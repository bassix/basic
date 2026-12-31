<?php

declare(strict_types=1);

namespace App\Tests\Unit\Comment;

use App\Core\Comment\Application\CommentBudgets;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Tests\Support\FixedClock;
use Monolog\Handler\TestHandler;
use Monolog\Logger;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\RateLimiter\Storage\InMemoryStorage;
use Symfony\Component\RateLimiter\Storage\StorageInterface;

#[Group('critical')]
final class CommentBudgetsTest extends TestCase
{
    #[TestWith(['client'])]
    #[TestWith(['email'])]
    #[TestWith(['site'])]
    public function testEachBudgetCountsIndependentlyAndResetsOnTheApplicationClock(string $limited): void
    {
        $storage = new InMemoryStorage();
        $budgets = [
            'client' => ['limit' => 10, 'interval' => 3600],
            'email'  => ['limit' => 10, 'interval' => 3600],
            'site'   => ['limit' => 120, 'interval' => 3600],
        ];
        $limits = new CommentBudgets($storage, new ClientKey('test'), new FixedClock(), new NullLogger(), $budgets);
        $limit = $budgets[$limited]['limit'];

        for ($i = 0; $i < $limit; ++$i) {
            $client = 'client' === $limited ? '192.0.2.1' : '192.0.2.' . ($i + 1);
            $email = 'email' === $limited ? 'same@example.org' : 'reader' . $i . '@example.org';
            $limits->admit($client, $email);
        }

        try {
            $limits->admit('192.0.2.1', 'email' === $limited ? 'same@example.org' : 'fresh@example.org');
            self::fail('An exhausted comment budget must refuse.');
        } catch (Rejected $refused) {
            self::assertSame(Rejection::RateLimited, $refused->reason);
            self::assertSame(3600, $refused->retryAfter);
        }
        $later = new CommentBudgets(
            $storage,
            new ClientKey('test'),
            new FixedClock('2031-03-04 11:00:00'),
            new NullLogger(),
            $budgets,
        );
        $later->admit('192.0.2.1', 'same@example.org');
        self::assertNotNull($storage->fetch('comment_site-all'));
    }

    public function testStorageFailureAdmitsButLogsOnlyTheFailureCategory(): void
    {
        $storage = self::createStub(StorageInterface::class);
        $storage->method('fetch')->willThrowException(new \RuntimeException('private-storage-canary'));
        $handler = new TestHandler();
        $limits = new CommentBudgets($storage, new ClientKey('test'), new FixedClock(), new Logger('abuse', [$handler]), [
            'client' => ['limit' => 10, 'interval' => 3600],
            'email'  => ['limit' => 10, 'interval' => 3600],
            'site'   => ['limit' => 120, 'interval' => 3600],
        ]);
        $limits->admit('192.0.2.1', 'private@example.org');
        self::assertCount(1, $handler->getRecords());
        self::assertSame([
            'event'  => 'comment_submission',
            'result' => 'store_unavailable',
        ], $handler->getRecords()[0]->context);
        self::assertStringNotContainsString('private', json_encode($handler->getRecords(), \JSON_THROW_ON_ERROR));
    }
}
