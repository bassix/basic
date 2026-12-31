<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Identity\Domain\ResetMailRecord;
use App\Core\Shared\Application\IsolatedTransaction;
use App\Core\Shared\Application\Transaction;
use DAMA\DoctrineTestBundle\PHPUnit\SkipDatabaseRollback;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\TransactionIsolationLevel;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** Where the port refuses to start (#2811). What bad work does to the next one: AddressErasureTest. */
final class IsolatedTransactionTest extends KernelTestCase
{
    /** @return iterable<string, array{\Closure(IsolatedTransaction): mixed}> */
    public static function callers(): iterable
    {
        $nothing = static function (): void {};

        yield 'inside a transaction' => [static fn (IsolatedTransaction $isolated): mixed => self::getContainer()->get(Transaction::class)->run(static fn (): ?\Throwable => $isolated->attempt($nothing))];

        yield 'with a write that is not flushed' => [static function (IsolatedTransaction $isolated) use ($nothing): void {
            self::getContainer()->get(EntityManagerInterface::class)->persist(new ResetMailRecord('id', 'user'));
            $isolated->attempt($nothing);
        }];
    }

    /** @param \Closure(IsolatedTransaction): mixed $caller */
    #[DataProvider('callers')]
    public function testItStartsOnlyWhereNothingIsOpen(\Closure $caller): void
    {
        $this->expectException(\LogicException::class);
        $this->expectExceptionMessageIsOrContains('nothing is open or waiting');
        $caller(self::getContainer()->get(IsolatedTransaction::class));
    }

    /** DBAL remembers a level that somebody has set, also across close(), but never sets it again. So a new connection has its own. */
    #[SkipDatabaseRollback]
    public function testAfterAFailureTheConnectionHasItsOwnIsolationLevelAgain(): void
    {
        $db = self::getContainer()->get(Connection::class);
        $level = static fn (): mixed => $db->fetchOne(match (true) {
            $db->getDatabasePlatform() instanceof SQLitePlatform        => 'PRAGMA read_uncommitted',
            $db->getDatabasePlatform() instanceof AbstractMySQLPlatform => 'SELECT @@transaction_isolation',
            default                                                     => 'SHOW transaction_isolation',
        });
        $own = $level();
        $set = null;
        $failure = self::getContainer()->get(IsolatedTransaction::class)->contain(static function () use ($db, $level, &$set): never {
            $db->setTransactionIsolation(TransactionIsolationLevel::SERIALIZABLE);
            $set = $level();

            throw new \RuntimeException('An invented failure.');
        });
        self::assertInstanceOf(\RuntimeException::class, $failure);
        self::assertNotSame($own, $set);
        self::assertSame($own, $level());
    }
}
