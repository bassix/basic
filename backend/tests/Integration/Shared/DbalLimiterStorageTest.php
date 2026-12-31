<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Infrastructure\RateLimit\DbalLimiterStorage;
use App\Tests\Support\DeadlockingConnection;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Driver\PDO\Exception as NativeFailure;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Exception\DeadlockException;
use Doctrine\DBAL\Exception\DriverException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\RateLimiter\Policy\Window;

/** The limiter storage on the migrated table of the selected engine; reads and writes never hide an error. */
#[Group('critical')]
final class DbalLimiterStorageTest extends KernelTestCase
{
    public function testAStateIsStoredReplacedFetchedAndDeleted(): void
    {
        $storage = new DbalLimiterStorage($this->connection());
        $storage->save(new Window('limiter-key', 600, 5));
        $window = new Window('limiter-key', 600, 5);
        $window->add(2);
        $storage->save($window);

        $state = $storage->fetch('limiter-key');
        self::assertInstanceOf(Window::class, $state);
        self::assertSame(2, $state->getHitCount());
        self::assertSame(1, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM rate_limit_states'));

        $storage->delete('limiter-key');
        self::assertNull($storage->fetch('limiter-key'));
    }

    public function testExpiredStatesAreInvisibleAndCollected(): void
    {
        $connection = $this->connection();
        $storage = new DbalLimiterStorage($connection);
        $connection->insert('rate_limit_states', ['id' => sha1('old-key'), 'state' => base64_encode(serialize(new Window('old-key', 60, 5))), 'expires_at' => time() - 10]);

        self::assertNull($storage->fetch('old-key'));
        $storage->save(new Window('new-key', 60, 5));
        self::assertSame(1, (int) $connection->fetchOne('SELECT COUNT(*) FROM rate_limit_states'));
    }

    public function testACorruptRowIsAnErrorNotAMiss(): void
    {
        $connection = $this->connection();
        $connection->insert('rate_limit_states', ['id' => sha1('bad-key'), 'state' => '%%%not-base64-or-state%%%', 'expires_at' => time() + 600]);

        $this->expectException(\RuntimeException::class);
        new DbalLimiterStorage($connection)->fetch('bad-key');
    }

    #[DataProvider('unreadableValues')]
    public function testAnEmptyOrUnreadableValueIsAnErrorWithoutWarning(string $stored): void
    {
        $connection = $this->connection();
        $connection->insert('rate_limit_states', ['id' => sha1('odd-key'), 'state' => $stored, 'expires_at' => time() + 600]);

        $sentinel = static fn (): bool => false;
        set_error_handler($sentinel);

        try {
            new DbalLimiterStorage($connection)->fetch('odd-key');
            self::fail('An unreadable value must be an error, never a miss.');
        } catch (\RuntimeException) {
            // expected
        } finally {
            $active = set_error_handler(static fn (): bool => false);
            restore_error_handler();
            restore_error_handler();
        }

        self::assertSame($sentinel, $active, 'the previous error handler is active again');
    }

    /** @return iterable<string, array{string}> */
    public static function unreadableValues(): iterable
    {
        yield 'empty' => [''];

        yield 'base64 of text that is no serialized value' => [base64_encode('garbage')];
    }

    public function testAStateOfAnotherClassIsRefused(): void
    {
        $connection = $this->connection();
        $connection->insert('rate_limit_states', ['id' => sha1('evil-key'), 'state' => base64_encode(serialize(new \ArrayObject(['x']))), 'expires_at' => time() + 600]);

        $this->expectException(\RuntimeException::class);
        new DbalLimiterStorage($connection)->fetch('evil-key');
    }

    public function testAMissingTableIsAnErrorForReads(): void
    {
        $this->expectException(\Throwable::class);
        new DbalLimiterStorage(DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]))->fetch('any');
    }

    public function testAMissingTableIsAnErrorForWrites(): void
    {
        $this->expectException(\Throwable::class);
        new DbalLimiterStorage(DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]))->save(new Window('any', 60, 5));
    }

    /**
     * Collecting expired rows is housekeeping, and a lost race stays quiet. Not inside a transaction of the caller, such as
     * the sign-up to the newsletter: MariaDB has ended the whole of it with the deadlock, and what went on would be written
     * statement by statement without what came before (#3082).
     */
    public function testADeadlockOfTheCleanUpIsQuietOnlyOutsideATransaction(): void
    {
        // A connection of its own beside the transaction of the test: what it stores is committed and removed at the end.
        $connection = DriverManager::getConnection(['wrapperClass' => DeadlockingConnection::class] + $this->connection()->getParams());
        self::assertInstanceOf(DeadlockingConnection::class, $connection);
        $storage = new DbalLimiterStorage($connection);

        try {
            $connection->strikeAt('DELETE FROM rate_limit_states WHERE expires_at');
            $storage->save(new Window('deadlock-key', 60, 5));
            self::assertInstanceOf(Window::class, $storage->fetch('deadlock-key'), 'The state is stored, the clean-up waits for the next save.');

            $connection->beginTransaction();
            $connection->strikeAt('DELETE FROM rate_limit_states WHERE expires_at');

            try {
                $storage->save(new Window('deadlock-key', 60, 5));
                self::fail('The deadlock was swallowed inside the transaction of the caller.');
            } catch (DeadlockException $deadlock) {
                self::assertStringContainsString('Deadlock', $deadlock->getMessage());
            } finally {
                $connection->rollBack();
            }
        } finally {
            $storage->delete('deadlock-key');
            $connection->close();
        }
    }

    /**
     * A deadlock can arrive under the failed rollback of its level. The save is repeated and the clean-up stays quiet all
     * the same, because both ask the one helper; a failure that is no contention is passed on at both places (#3082).
     */
    public function testACoveredDeadlockIsTreatedLikeAPlainOneAndEveryOtherFailureIsPassedOn(): void
    {
        $connection = DriverManager::getConnection(['wrapperClass' => DeadlockingConnection::class] + $this->connection()->getParams());
        self::assertInstanceOf(DeadlockingConnection::class, $connection);
        $storage = new DbalLimiterStorage($connection);
        $deadlock = new DeadlockException(NativeFailure::new(new \PDOException('Deadlock found when trying to get lock')), null);
        $covered = new DriverException(NativeFailure::new(new \PDOException('The rollback of the level failed', 0, $deadlock)), null);
        $other = new DriverException(NativeFailure::new(new \PDOException('The disk is full')), null);
        $places = ['the save' => 'DELETE FROM rate_limit_states WHERE id', 'the clean-up' => 'DELETE FROM rate_limit_states WHERE expires_at'];

        try {
            foreach ($places as $place => $statement) {
                $connection->strikeAt($statement, failure: $covered);
                $storage->save(new Window('covered-key', 60, 5));
                self::assertInstanceOf(Window::class, $storage->fetch('covered-key'), $place . ' takes the covered deadlock for contention.');
                $storage->delete('covered-key');

                $connection->strikeAt($statement, failure: $other);

                try {
                    $storage->save(new Window('covered-key', 60, 5));
                    self::fail($place . ' swallowed or repeated a failure that is no contention.');
                } catch (DriverException $failure) {
                    self::assertSame($other, $failure);
                }

                $storage->delete('covered-key');
            }
        } finally {
            $storage->delete('covered-key');
            $connection->close();
        }
    }

    private function connection(): Connection
    {
        $connection = self::getContainer()->get('doctrine.dbal.default_connection');
        self::assertInstanceOf(Connection::class, $connection);

        return $connection;
    }
}
