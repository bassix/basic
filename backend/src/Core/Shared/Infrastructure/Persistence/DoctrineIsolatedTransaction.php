<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use App\Core\Shared\Application\IsolatedTransaction;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\Persistence\ManagerRegistry;

final readonly class DoctrineIsolatedTransaction implements IsolatedTransaction
{
    public function __construct(private DoctrineTransaction $transaction, private EntityManagerInterface $em, private ManagerRegistry $registry)
    {
    }

    public function attempt(callable $work): ?\Throwable
    {
        return $this->contain(function () use ($work): void {
            $this->transaction->runWriting(function () use ($work): void {
                $work();
                // PostgreSQL turns the commit after a swallowed error into a rollback without a word. This statement fails then.
                $this->em->getConnection()->executeQuery('SELECT 1');
            });
        });
    }

    public function contain(callable $work): ?\Throwable
    {
        $ground = $this->state();
        $connection = $this->connection();

        if ([0, $ground[1], $ground[2], true, 0, 0] !== $ground) {
            throw new \LogicException('An isolated transaction needs a state in which nothing is open or waiting to be written.');
        }

        try {
            $work();

            if ($this->state() === $ground && $this->connection() === $connection) {
                $this->em->clear();

                return null;
            }
            $failure = new \LogicException('The work ended without an error and left something open.');
        } catch (\Throwable $failure) {
        }
        $this->restore($connection, $ground[1], $ground[2]);

        return $this->state() === $ground ? $failure : throw new \LogicException('The state before the work cannot be restored.', previous: $failure);
    }

    /** @return array{int, bool, bool, bool, int, int} everything that one piece of work can hand on to the next */
    private function state(): array
    {
        $native = $this->em->getConnection()->getNativeConnection();
        $unit = $this->em->getUnitOfWork();
        $unit->computeChangeSets();

        return [
            $this->em->getConnection()->getTransactionNestingLevel(),
            $native instanceof \PDO && $native->inTransaction(),
            $this->em->getConnection()->isAutoCommit(),
            $this->em->isOpen(),
            \count([...$unit->getScheduledEntityInsertions(), ...$unit->getScheduledEntityUpdates(), ...$unit->getScheduledEntityDeletions(), ...$unit->getScheduledCollectionUpdates(), ...$unit->getScheduledCollectionDeletions()]),
            $this->transaction->pendingCallbacks(),
        ];
    }

    /**
     * The connection itself, not held: whoever closes it takes the settings of the others away.
     *
     * @return ?\WeakReference<object>
     */
    private function connection(): ?\WeakReference
    {
        $native = $this->em->getConnection()->getNativeConnection();

        return \is_object($native) ? \WeakReference::create($native) : null;
    }

    /**
     * The same for every failure: no transaction, a new connection, a new entity manager, no callbacks.
     *
     * @param ?\WeakReference<object> $original
     */
    private function restore(?\WeakReference $original, bool $inTransaction, bool $autoCommit): void
    {
        $connection = $this->em->getConnection();

        try {
            // On the connection itself: it takes every level at once, and also a transaction that Doctrine does not know. The
            // original is another one if the work has closed it and somebody still holds it.
            foreach ([$original?->get(), $connection->getNativeConnection()] as $native) {
                if ($native instanceof \PDO && $native->inTransaction() !== $inTransaction) {
                    $native->rollBack();
                }
            }
        } catch (\Throwable) {
            // A lost connection. It goes now anyway.
        }
        $connection->close();
        // DBAL keeps two things across close(): the mode, and the mark that allows only a rollback. An empty transaction takes it off.
        $connection->setAutoCommit($autoCommit);
        $connection->beginTransaction();
        $connection->rollBack();
        $this->transaction->dropCallbacks();
        // DoctrineBundle replaces the shared lazy manager in place, including references held by other services.
        $this->registry->resetManager();
    }
}
