<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Exception\DeadlockException;
use Doctrine\DBAL\Exception\RetryableException;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Messenger\Exception\TransportException;
use Symfony\Component\Process\Process;

/**
 * A transaction that the database ends while an inner level of it runs (#3082). MariaDB does that to the victim of a
 * deadlock: the whole transaction is rolled back, savepoints included. Doctrine then rolls back to the savepoint of the
 * level, which fails, and that failure used to stand in front of the deadlock. Doctrine also went on counting a
 * transaction: the next call of the port on that connection was refused, and work past the port was written statement
 * by statement and then reported as failed.
 *
 * The other process is `tests/Support/hidden-deadlock.php`: a kernel on a connection of its own, like a worker. The rows
 * are committed outside the transaction of the test and removed afterwards. No test measures a time.
 */
#[Group('serial')]
final class HiddenDeadlockTest extends KernelTestCase
{
    private const string A = 'test-3082-a';

    private const string B = 'test-3082-b';

    /** Beside the transaction of the test: what it writes is committed, as it is for the other process. */
    private Connection $own;

    protected function setUp(): void
    {
        self::bootKernel();
        $this->own = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $this->clean();

        foreach ([self::A, self::B] as $id) {
            $this->own->insert('rate_limit_states', ['id' => $id, 'state' => 'free', 'expires_at' => 2_000_000_000]);
        }
    }

    protected function tearDown(): void
    {
        $this->clean();
        $this->own->close();
        parent::tearDown();
    }

    public function testWhatFailedFirstStaysOnTopAndTheSameConnectionCommitsTheNextWork(): void
    {
        $signals = $this->signals();

        try {
            $output = $this->process('ended', $signals)->mustRun()->getOutput();
        } finally {
            $this->remove($signals);
        }

        self::assertSame($this->expected('DomainException: the first error'), $this->told($output));
        self::assertSame('free', $this->state(self::A), 'What the ended transaction had written is gone.');
    }

    public function testTheVictimOfARealDeadlockAtAnInnerLevelSeesTheDeadlockAndWorksOn(): void
    {
        if ($this->own->getDatabasePlatform() instanceof SQLitePlatform) {
            // One writer at a time and no locks on rows: there is nothing to deadlock on. The test above ends the
            // transaction in the same way on this engine.
            self::assertSame('free', $this->state(self::B));

            return;
        }

        $told = $this->victim('deadlock', fn (): int|string => $this->own->update('rate_limit_states', ['state' => 'contender'], ['id' => self::B]));

        self::assertStringStartsWith(DeadlockException::class . ':', $told['first'] ?? '', 'The deadlock itself reaches the caller, not the failed rollback to the savepoint: ' . implode(' | ', $told));
        self::assertSame($this->expected($told['first']), $told);
        self::assertSame('contender', $this->state(self::A), 'What the victim had written is gone, and the other transaction went through.');
    }

    /**
     * A request that plans a mail: it writes its record and stores a message in the queue, inside one transaction. The
     * transport rolls the level of its insert back in a `catch`, so on MariaDB the deadlock at that insert is lost and
     * the failed rollback to the savepoint is all that arrives; PostgreSQL keeps the savepoint and the deadlock.
     */
    public function testTheVictimOfADeadlockWhileItsMessageIsStoredIsToldToComeBackAndWorksOn(): void
    {
        $platform = $this->own->getDatabasePlatform();

        if ($platform instanceof SQLitePlatform) {
            // Nothing to deadlock on. QueuedMessageDeadlockTest ends the transaction at the insert on this engine.
            self::assertSame(0, $this->probesInTheQueue());

            return;
        }
        // What stands in the way of the insert: on MariaDB the range a worker locks when it looks for its next message,
        // on PostgreSQL, which locks no ranges, the table.
        $hold = $platform instanceof PostgreSQLPlatform
            ? 'LOCK TABLE messenger_messages IN EXCLUSIVE MODE'
            : "SELECT id FROM messenger_messages WHERE queue_name = 'default' FOR UPDATE";

        $told = $this->victim('queue', fn (): array => $this->own->executeQuery($hold)->fetchAllAssociative());

        self::assertStringStartsWith(TransportException::class . ':', $told['first'] ?? '', implode(' | ', $told));
        self::assertSame(['first' => $told['first'], 'contention' => 'yes'] + $this->expected($told['first']), $told, 'Who asks is told to come back, and the connection works on.');
        self::assertSame('contender', $this->state(self::A), 'What the victim had written is gone, and the other transaction went through.');
        self::assertSame(0, $this->probesInTheQueue(), 'The message of the victim is not in the queue.');
    }

    /**
     * The worker itself: `messenger:consume` in the other process, on the real queue and the real bus. The handler of the
     * first message loses its transaction below a level that was opened past the port; the worker stores its retry and
     * takes the second message on the same connection.
     */
    public function testAWorkerDoesTheWorkOfTheNextMessageExactlyOnceAfterAHiddenDeadlock(): void
    {
        self::assertSame(0, $this->probesInTheQueue(), 'No message of this test waits in the queue.');
        $signals = $this->signals();

        try {
            $process = $this->process('worker', $signals);
            $process->run();
        } finally {
            $this->remove($signals);
        }
        $told = [];

        foreach (explode("\n", trim($process->getOutput())) as $line) {
            [$name, $value] = explode(': ', $line, 2) + [1 => ''];
            $told[$name] = $value;
        }
        $told['rows of the second message'] = (string) $this->own->fetchOne("SELECT COUNT(*) FROM rate_limit_states WHERE id = 'test-3082-worker'");
        $told['messages left'] = (string) $this->probesInTheQueue();

        self::assertSame(
            ['first' => '0', 'counted' => '0', 'second' => '0', 'rows of the second message' => '1', 'messages left' => '1'],
            $told,
            'The worker goes on, the second message is done once, and the first one waits for its retry. ' . $process->getErrorOutput(),
        );
    }

    /**
     * The scene of a deadlock: the test holds something, the other process holds row A and then asks for what the test
     * holds, and the test closes the circle by asking for row A.
     *
     * @param \Closure(): mixed $hold takes what the other process will wait for
     *
     * @return array<string, string> what the other process told, after the database has ended its transaction
     */
    private function victim(string $way, \Closure $hold): array
    {
        // How long the other process gets to reach its wait before the circle is closed. It only shapes the scene:
        // PostgreSQL ends the one that waited first, MariaDB the one that has written less.
        foreach ([500_000, 2_000_000] as $pause) {
            $signals = $this->signals();
            $victim = $this->process($way, $signals);
            $this->own->beginTransaction();

            try {
                $hold();

                foreach (range(1, 200) as $n) {
                    $this->own->insert('rate_limit_states', ['id' => sprintf('test-3082-w%03d', $n), 'state' => 'weight', 'expires_at' => 2_000_000_000]);
                }
                $victim->start();

                while (!file_exists($signals . '/holding-a')) {
                    self::assertTrue($victim->isRunning(), 'The other process ended before it held its row: ' . $victim->getErrorOutput() . $victim->getOutput());
                    usleep(50_000);
                }
                usleep($pause);
                // Closes the circle, and waits until the database has ended the other transaction.
                $this->own->update('rate_limit_states', ['state' => 'contender'], ['id' => self::A]);
                $this->own->commit();
            } catch (RetryableException) {
                // The database ended this side and the other process went through. Once more, with more time for it.
                $this->own->rollBack();
                $victim->wait();
                $this->own->executeStatement("DELETE FROM rate_limit_states WHERE id IN ('test-3082-next', 'test-3082-direct')");
                $this->own->executeStatement("DELETE FROM messenger_messages WHERE body LIKE '%DeadlockProbe%'");
                $this->own->update('rate_limit_states', ['state' => 'free'], ['id' => self::A]);
                $this->own->update('rate_limit_states', ['state' => 'free'], ['id' => self::B]);

                continue;
            } finally {
                $victim->wait();
                $this->remove($signals);
            }

            self::assertSame(0, $victim->getExitCode(), $victim->getErrorOutput() . $victim->getOutput());

            return $this->told($victim->getOutput());
        }

        self::fail('The database ended the transaction of the test and not the one of the other process, twice.');
    }

    /**
     * @return array<string, string> what the other process tells when the connection works on, and the rows of that work
     */
    private function expected(string $first): array
    {
        return ['first' => $first, 'counted' => '0', 'next' => 'committed', 'direct' => 'committed', 'rows' => 'test-3082-direct test-3082-next'];
    }

    /**
     * @return array<string, string> the lines of the other process by their name, and the rows its following work left
     */
    private function told(string $output): array
    {
        $told = [];

        foreach (explode("\n", trim($output)) as $line) {
            [$name, $value] = explode(': ', $line, 2) + [1 => ''];
            $told[$name] = $value;
        }
        $rows = $this->own->fetchFirstColumn("SELECT id FROM rate_limit_states WHERE id IN ('test-3082-next', 'test-3082-direct') ORDER BY id");

        return $told + ['rows' => implode(' ', array_map(strval(...), $rows))];
    }

    private function state(string $id): string
    {
        return (string) $this->own->fetchOne('SELECT state FROM rate_limit_states WHERE id = ?', [$id]);
    }

    private function process(string $way, string $signals): Process
    {
        $projectDir = \dirname(__DIR__, 3);

        return new Process([\PHP_BINARY, $projectDir . '/tests/Support/hidden-deadlock.php', $signals, $way], $projectDir, timeout: 900);
    }

    private function signals(): string
    {
        $signals = sys_get_temp_dir() . '/hidden-deadlock-' . bin2hex(random_bytes(6));
        mkdir($signals);

        return $signals;
    }

    private function remove(string $signals): void
    {
        $files = glob($signals . '/*');
        array_map(unlink(...), false === $files ? [] : $files);
        rmdir($signals);
    }

    private function probesInTheQueue(): int
    {
        return (int) $this->own->fetchOne("SELECT COUNT(*) FROM messenger_messages WHERE body LIKE '%DeadlockProbe%'");
    }

    private function clean(): void
    {
        $this->own->executeStatement("DELETE FROM rate_limit_states WHERE id LIKE 'test-3082-%'");
        $this->own->executeStatement("DELETE FROM messenger_messages WHERE body LIKE '%DeadlockProbe%'");
    }
}
