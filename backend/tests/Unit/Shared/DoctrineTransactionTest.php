<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Driver\Exception as DriverFailure;
use Doctrine\DBAL\Exception\DeadlockException;
use Doctrine\DBAL\Exception\DriverException;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class DoctrineTransactionTest extends TestCase
{
    public function testNestedCallbacksRunOnlyAfterTheOuterManagedCommitAndRollbackDiscardsThem(): void
    {
        $events = [];
        $em = self::createStub(EntityManagerInterface::class);
        $em->method('wrapInTransaction')->willReturnCallback(static function (callable $work) use (&$events): mixed {
            $value = $work();
            $events[] = 'commit';

            return $value;
        });
        $transaction = new DoctrineTransaction($em);

        $transaction->run(function () use ($transaction, &$events): void {
            $transaction->run(function () use ($transaction, &$events): void {
                $transaction->afterCommit(static function () use (&$events): void {
                    $events[] = 'callback';
                });
            });
            self::assertSame(['commit'], $events);
        });
        self::assertSame(['commit', 'commit', 'callback'], $events);

        try {
            $transaction->run(function () use ($transaction, &$events): never {
                $transaction->afterCommit(static function () use (&$events): void {
                    $events[] = 'rolled-back callback';
                });

                throw new \RuntimeException('rollback');
            });
        } catch (\RuntimeException $error) {
            self::assertSame('rollback', $error->getMessage());
        }
        self::assertSame(['commit', 'commit', 'callback'], $events);
    }

    public function testAllCallbacksRunEvenIfTheFirstFailsAfterCommit(): void
    {
        $em = self::createStub(EntityManagerInterface::class);
        $em->method('wrapInTransaction')->willReturnCallback(static fn (callable $work): mixed => $work());
        $transaction = new DoctrineTransaction($em);
        $secondRan = false;

        try {
            $transaction->run(function () use ($transaction, &$secondRan): void {
                $transaction->afterCommit(static function (): never {
                    throw new \RuntimeException('first callback failed');
                });
                $transaction->afterCommit(static function () use (&$secondRan): void {
                    $secondRan = true;
                });
            });
            self::fail('The first callback error must propagate.');
        } catch (\RuntimeException $error) {
            self::assertSame('first callback failed', $error->getMessage());
        }
        self::assertTrue($secondRan);
    }

    /**
     * Doctrine rolls a level back in a `finally`; on MariaDB that rollback fails when a deadlock has ended the transaction
     * (#3082). PHP then throws the failure of the rollback, with what the work threw hanging in its chain.
     */
    public function testTheFailedRollbackOfALevelDoesNotStandInFrontOfWhatTheWorkThrew(): void
    {
        $em = self::createStub(EntityManagerInterface::class);
        $em->method('wrapInTransaction')->willReturnCallback(static function (callable $work): mixed {
            try {
                return $work();
            } catch (\Throwable $onItsWay) {
                throw new \RuntimeException('SAVEPOINT DOCTRINE_2 does not exist', 0, $onItsWay);
            }
        });
        $first = new \DomainException('the first error');

        self::assertSame($first, $this->failureOf(new DoctrineTransaction($em), $first));
    }

    /** A flush is a level of its own, below this class: its failed rollback arrives in front of the deadlock. */
    public function testADeadlockThatAFlushCoveredComesBackOnTop(): void
    {
        $deadlock = new DeadlockException($this->driver('Deadlock found when trying to get lock; try restarting transaction'), null);
        $covering = new DriverException($this->driver('SAVEPOINT DOCTRINE_2 does not exist', $deadlock), null);
        $em = self::createStub(EntityManagerInterface::class);
        // The work is done; then the flush of Doctrine meets the deadlock, and the rollback of its level fails.
        $em->method('wrapInTransaction')->willReturnCallback(static function (callable $work) use ($covering): never {
            $work();

            throw $covering;
        });

        self::assertSame($deadlock, $this->failureOf(new DoctrineTransaction($em), null));
    }

    public function testAfterAFailureTheOutermostCallLeavesNoConnectionThatStillCountsATransaction(): void
    {
        $connection = $this->createMock(Connection::class);
        // Free at the start; after the failure Doctrine still counts the level whose rollback failed.
        $connection->method('isTransactionActive')->willReturn(false, true);
        $connection->expects(self::once())->method('close');
        $em = self::createStub(EntityManagerInterface::class);
        $em->method('getConnection')->willReturn($connection);
        $em->method('wrapInTransaction')->willReturnCallback(static fn (callable $work): mixed => $work());
        $failure = new \RuntimeException('the work failed');

        self::assertSame($failure, $this->failureOf(new DoctrineTransaction($em), $failure));
    }

    public function testAnInnerCallLeavesTheConnectionToTheOutermostOne(): void
    {
        $connection = $this->createMock(Connection::class);
        $connection->method('isTransactionActive')->willReturn(false);
        $connection->expects(self::never())->method('close');
        $em = self::createStub(EntityManagerInterface::class);
        $em->method('getConnection')->willReturn($connection);
        $em->method('wrapInTransaction')->willReturnCallback(static fn (callable $work): mixed => $work());
        $transaction = new DoctrineTransaction($em);
        $refusal = new \DomainException('refused');

        $answer = $transaction->run(fn (): ?\Throwable => $this->failureOf($transaction, $refusal));

        self::assertSame($refusal, $answer, 'The outer work caught the failure of the inner call and went on.');
    }

    /** What a call of the port throws when its work throws `$failure`, or does nothing when that is null. */
    private function failureOf(DoctrineTransaction $transaction, ?\Throwable $failure): ?\Throwable
    {
        try {
            $transaction->run(static function () use ($failure): void {
                if ($failure instanceof \Throwable) {
                    throw $failure;
                }
            });
        } catch (\Throwable $thrown) {
            return $thrown;
        }

        return null;
    }

    private function driver(string $message, ?\Throwable $previous = null): DriverFailure
    {
        return new class($message, 0, $previous) extends \Exception implements DriverFailure {
            public function getSQLState(): ?string
            {
                return null;
            }
        };
    }
}
