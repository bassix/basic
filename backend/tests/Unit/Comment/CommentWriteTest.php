<?php

declare(strict_types=1);

namespace App\Tests\Unit\Comment;

use App\Core\Comment\Infrastructure\Persistence\CommentWrite;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Doctrine\DBAL\Driver\PDO\Exception;
use Doctrine\DBAL\Exception\LockWaitTimeoutException;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;

#[Group('critical')]
final class CommentWriteTest extends TestCase
{
    public function testWritingTransactionContentionIsRetryableAndTheFenceIsReleased(): void
    {
        $transaction = $this->createMock(Transaction::class);
        $transaction->expects(self::never())->method('run');
        $driver = Exception::new(new \PDOException('database is locked'));
        $busy = new LockWaitTimeoutException($driver, null);
        $transaction->expects(self::exactly(2))->method('runWriting')
            ->willReturnCallback(static function (callable $work) use ($busy): mixed {
                static $first = true;

                if ($first) {
                    $first = false;

                    throw $busy;
                }

                return $work();
            });
        $writes = new CommentWrite($transaction, new LockFactory(new InMemoryStore()));

        try {
            $writes->run(static fn (): string => 'unreachable');
            self::fail('A busy database must refuse moderation.');
        } catch (Rejected $refused) {
            self::assertSame(Rejection::StoreUnavailable, $refused->reason);
            self::assertSame(503, $refused->reason->status());
        }
        self::assertSame('changed', $writes->run(static fn (): string => 'changed'));
    }
}
