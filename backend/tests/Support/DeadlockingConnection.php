<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Driver\Exception as DriverFailure;
use Doctrine\DBAL\Exception\DeadlockException;

/**
 * A connection on which a chosen statement ends the way the statement of the victim of a deadlock ends, as far as the
 * application sees it: with Doctrine's DeadlockException. It writes down what is sent after that, so a test can show
 * that nothing touches a transaction that the database has ended (#3082). Use it as `wrapperClass`.
 *
 * On request the transaction is really gone by then, with its savepoints, as MariaDB leaves the victim.
 */
final class DeadlockingConnection extends Connection
{
    /** @var list<string> the statements sent after the deadlock */
    public array $afterwards = [];

    private ?string $victim = null;

    private bool $struck = false;

    private bool $ends = false;

    private ?\Throwable $failure = null;

    /**
     * The next statement that starts like this ends in a deadlock.
     *
     * @param bool            $endsTheTransaction whether the database also rolls the whole transaction back, as MariaDB does
     * @param \Throwable|null $failure            what the statement throws in place of the plain DeadlockException
     */
    public function strikeAt(string $start, bool $endsTheTransaction = false, ?\Throwable $failure = null): void
    {
        $this->failure = $failure;
        $this->victim = $start;
        $this->ends = $endsTheTransaction;
        $this->struck = false;
        $this->afterwards = [];
    }

    public function executeStatement(string $sql, array $params = [], array $types = []): int|string
    {
        if ($this->struck) {
            $this->afterwards[] = $sql;
        }

        if (null !== $this->victim && !$this->struck && str_starts_with($sql, $this->victim)) {
            $this->struck = true;
            $native = $this->getNativeConnection();

            if ($this->ends && $native instanceof \PDO) {
                $native->exec('ROLLBACK');
            }

            throw $this->failure ?? new DeadlockException(new class('Deadlock found when trying to get lock; try restarting transaction') extends \Exception implements DriverFailure {
                public function getSQLState(): string
                {
                    return '40001';
                }
            }, null);
        }

        return parent::executeStatement($sql, $params, $types);
    }
}
