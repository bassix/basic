<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Infrastructure\Persistence\Contention;
use Doctrine\DBAL\Driver\Exception as DriverFailure;
use Doctrine\DBAL\Exception\DeadlockException;
use Doctrine\DBAL\Exception\DriverException;
use Doctrine\DBAL\Exception\LockWaitTimeoutException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Exception\HandlerFailedException;
use Symfony\Component\Messenger\Exception\TransportException;

/**
 * A deadlock is found also when the failed rollback of a transaction level stands in front of it, or is all that is left
 * of it (#3082).
 */
#[Group('critical')]
final class ContentionTest extends TestCase
{
    public function testADeadlockAndALockWaitThatRanOutAreFoundByTheirClass(): void
    {
        $deadlock = new DeadlockException($this->driver('Deadlock found when trying to get lock; try restarting transaction'), null);
        $timeout = new LockWaitTimeoutException($this->driver('Lock wait timeout exceeded; try restarting transaction'), null);

        self::assertTrue(Contention::in($deadlock));
        self::assertTrue(Contention::in($timeout));
        self::assertSame($deadlock, Contention::uncovered($deadlock));
    }

    public function testADeadlockBehindTheFailedRollbackOfALevelIsFoundAndComesBack(): void
    {
        $deadlock = new DeadlockException($this->driver('Deadlock found when trying to get lock; try restarting transaction'), null);
        $covering = $this->covered($deadlock);

        self::assertInstanceOf(DriverException::class, $covering);
        self::assertNotInstanceOf(DeadlockException::class, $covering);
        self::assertTrue(Contention::in($covering));
        self::assertSame($deadlock, Contention::uncovered($covering));
    }

    public function testAFailureOfTheApplicationIsNeverOneWhateverItsChainHolds(): void
    {
        $deadlock = new DeadlockException($this->driver('Deadlock found when trying to get lock; try restarting transaction'), null);
        $refusal = new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $deadlock);

        self::assertFalse(Contention::in($refusal));
        self::assertSame($refusal, Contention::uncovered($refusal));
        self::assertFalse(Contention::in(new \RuntimeException('something else', 0, $deadlock)));
    }

    public function testAnotherFailureOfTheDatabaseStaysWhatItIs(): void
    {
        $syntax = new DriverException($this->driver('You have an error in your SQL syntax'), null);

        self::assertFalse(Contention::in($syntax));
        self::assertSame($syntax, Contention::uncovered($syntax));
    }

    /**
     * Messenger's Doctrine transport rolls the level of its insert back in a `catch`: on MariaDB the deadlock at that
     * insert is not kept at all, and what arrives is the failed rollback inside a TransportException.
     */
    public function testADeadlockWhileAMessageIsStoredIsReadThroughTheWrappersOfMessenger(): void
    {
        $lost = new DriverException($this->driver('SQLSTATE[42000]: Syntax error or access violation: 1305 SAVEPOINT DOCTRINE_3 does not exist', null, 1305, '42000'), null);
        $sent = new TransportException($lost->getMessage(), 0, $lost);
        // The mail dispatcher opens a level of its own around the send, whose rollback fails as well.
        $outer = new DriverException($this->driver('SQLSTATE[42000]: Syntax error or access violation: 1305 SAVEPOINT DOCTRINE_2 does not exist', $sent, 1305, '42000'), null);
        $handled = new HandlerFailedException(new Envelope(new \stdClass()), [$outer]);
        // PostgreSQL keeps the savepoint, so there the deadlock itself comes back inside the wrapper.
        $kept = new TransportException('deadlock detected', 0, new DeadlockException($this->driver('deadlock detected'), null));

        self::assertTrue(Contention::in($sent));
        self::assertTrue(Contention::in($outer));
        self::assertTrue(Contention::in($handled));
        self::assertTrue(Contention::in($kept));
        self::assertSame($handled, Contention::uncovered($handled), 'A wrapper of Messenger stays what it is: who catches it, still does.');
        self::assertSame($kept, Contention::uncovered($kept));
    }

    public function testAWrapperOfMessengerWithoutAFailureOfTheDatabaseIsNeverOne(): void
    {
        $deadlock = new DeadlockException($this->driver('Deadlock found when trying to get lock; try restarting transaction'), null);
        $refused = new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $deadlock);

        self::assertFalse(Contention::in(new TransportException('The queue cannot be reached.')));
        self::assertFalse(Contention::in(new TransportException('The queue cannot be reached.', 0, new \RuntimeException('no route to host', 0, $deadlock))));
        self::assertFalse(Contention::in(new HandlerFailedException(new Envelope(new \stdClass()), [new \DomainException('the handler refused')])));
        self::assertFalse(Contention::in(new HandlerFailedException(new Envelope(new \stdClass()), [$refused])), 'The refusal of a handler is an answer already.');
    }

    /** @param int $code the number of the error as the driver gives it */
    #[DataProvider('failures')]
    public function testOnlyTheSavepointOfALevelOfDoctrineThatIsGoneCounts(bool $contention, string $message, int $code, ?string $state): void
    {
        self::assertSame($contention, Contention::in(new DriverException($this->driver($message, null, $code, $state), null)));
    }

    /** @return iterable<string, array{bool, string, int, ?string}> */
    public static function failures(): iterable
    {
        yield 'MariaDB: the level of Doctrine' => [true, 'SQLSTATE[42000]: Syntax error or access violation: 1305 SAVEPOINT DOCTRINE_2 does not exist', 1305, '42000'];

        yield 'SQLite: the level of Doctrine' => [true, 'SQLSTATE[HY000]: General error: 1 no such savepoint: DOCTRINE_2', 1, 'HY000'];

        yield 'PostgreSQL: the level of Doctrine' => [true, 'SQLSTATE[3B001]: Invalid savepoint specification: 7 ERROR:  savepoint "doctrine_2" does not exist', 7, '3B001'];

        yield 'a savepoint of another name' => [false, 'SQLSTATE[42000]: Syntax error or access violation: 1305 SAVEPOINT before_import does not exist', 1305, '42000'];

        yield 'a procedure that does not exist' => [false, 'SQLSTATE[42000]: Syntax error or access violation: 1305 PROCEDURE app.DOCTRINE_2 does not exist', 1305, '42000'];

        yield 'a statement with a savepoint of Doctrine that fails for its syntax' => [false, 'SQLSTATE[42000]: Syntax error or access violation: 1064 You have an error in your SQL syntax near \'SAVEPOINT DOCTRINE_2 x\'', 1064, '42000'];

        yield 'PostgreSQL: no transaction at all, which no deadlock leaves there' => [false, 'SQLSTATE[25P01]: No active sql transaction: 7 ERROR:  ROLLBACK TO SAVEPOINT can only be used in transaction blocks', 7, '25P01'];
    }

    /**
     * The chain as PHP builds it when the rollback of a level fails in a `finally` while the first failure is on its way:
     * the first failure hangs at the end of the chain of the new one. HiddenDeadlockTest lets Doctrine and PHP do it.
     */
    private function covered(\Throwable $first): DriverException
    {
        return new DriverException($this->driver('SAVEPOINT DOCTRINE_2 does not exist', $first), null);
    }

    private function driver(string $message, ?\Throwable $previous = null, int $code = 0, ?string $state = null): DriverFailure
    {
        return new class($message, $code, $previous, $state) extends \Exception implements DriverFailure {
            public function __construct(string $message, int $code, ?\Throwable $previous, private readonly ?string $state)
            {
                parent::__construct($message, $code, $previous);
            }

            public function getSQLState(): ?string
            {
                return $this->state;
            }
        };
    }
}
