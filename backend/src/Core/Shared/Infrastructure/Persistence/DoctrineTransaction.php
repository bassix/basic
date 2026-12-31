<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use App\Core\Shared\Application\Transaction;
use Doctrine\ORM\EntityManagerInterface;

/**
 * The ORM transaction; nested calls join the outer transaction, so a port that opens its own (MailDispatcher) commits with the record.
 *
 * Doctrine makes a savepoint of every level inside a transaction, of a nested call as of each flush, and rolls back to it when
 * the level fails. That rollback can fail as well: MariaDB ends the whole transaction of the victim of a deadlock, savepoints
 * included (#3082). What failed first stays the answer then, and the outermost call leaves a connection that counts no
 * transaction, so the next piece of work begins a real one.
 */
final class DoctrineTransaction implements Transaction
{
    /** @var list<list<callable(): void>> */
    private array $afterCommit = [];

    public function __construct(private readonly EntityManagerInterface $em)
    {
    }

    public function run(callable $work): mixed
    {
        return $this->managed($work);
    }

    public function runWriting(callable $work): mixed
    {
        $connection = $this->em->getConnection();
        $native = $connection->isTransactionActive() ? null : $connection->getNativeConnection();
        $sqlite = $native instanceof \PDO && 'sqlite' === $native->getAttribute(\PDO::ATTR_DRIVER_NAME);

        if ($sqlite) {
            // The mode applies to the next BEGIN only, which wrapInTransaction() issues first.
            $native->setAttribute(\Pdo\Sqlite::ATTR_TRANSACTION_MODE, \Pdo\Sqlite::TRANSACTION_MODE_IMMEDIATE);
        }

        try {
            return $this->managed($work);
        } finally {
            if ($sqlite) {
                $native->setAttribute(\Pdo\Sqlite::ATTR_TRANSACTION_MODE, \Pdo\Sqlite::TRANSACTION_MODE_DEFERRED);
            }
        }
    }

    public function afterCommit(callable $callback): void
    {
        $index = count($this->afterCommit) - 1;

        if ($index < 0) {
            throw new \LogicException('An after-commit callback requires a managed transaction.');
        }

        $this->afterCommit[$index][] = $callback;
    }

    /** For DoctrineIsolatedTransaction: how many transactions wait for their commit with callbacks. */
    public function pendingCallbacks(): int
    {
        return \count($this->afterCommit);
    }

    public function dropCallbacks(): void
    {
        $this->afterCommit = [];
    }

    /**
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T
     */
    private function managed(callable $work): mixed
    {
        // DBAL ownership is observable here. DAMA's test-only driver isolation is below DBAL,
        // not an application-owned enclosing transaction or a production exception to this guard.
        if ([] === $this->afterCommit && $this->em->getConnection()->isTransactionActive()) {
            throw new \LogicException('A managed transaction cannot join an unmanaged database transaction.');
        }
        $this->afterCommit[] = [];

        /** @var \ArrayObject<int, \Throwable> $thrown what the work itself threw */
        $thrown = new \ArrayObject();

        try {
            $result = $this->em->wrapInTransaction(static function () use ($work, $thrown): mixed {
                try {
                    return $work();
                } catch (\Throwable $error) {
                    $thrown->append($error);

                    throw $error;
                }
            });
        } catch (\Throwable $error) {
            array_pop($this->afterCommit);

            if ([] === $this->afterCommit) {
                // Doctrine still counts a transaction when the rollback of a level failed, while the database has ended everything.
                LeftoverTransaction::end($this->em->getConnection());
            }

            // The failed rollback of a level must not stand in front of what failed first: who repeats on a deadlock looks for it.
            throw Contention::uncovered($thrown[0] ?? $error);
        }

        /** @var list<callable(): void> $callbacks */
        $callbacks = array_pop($this->afterCommit);
        $parent = count($this->afterCommit) - 1;

        if ($parent >= 0) {
            array_push($this->afterCommit[$parent], ...$callbacks);
        } else {
            if ($this->em->getConnection()->isTransactionActive()) {
                // This wrapper owned the initial level. Unbalanced work must not leave partially committed
                // database changes or publish callbacks while a caller could still roll them back.
                for ($remaining = $this->em->getConnection()->getTransactionNestingLevel(); $remaining > 0; --$remaining) {
                    $this->em->getConnection()->rollBack();
                }
                $this->em->close();

                throw new \LogicException('Managed callbacks require the actual outer database commit.');
            }
            $firstError = null;

            foreach ($callbacks as $callback) {
                try {
                    $callback();
                } catch (\Throwable $error) {
                    $firstError ??= $error;
                }
            }

            if ($firstError instanceof \Throwable) {
                throw $firstError;
            }
        }

        return $result;
    }
}
