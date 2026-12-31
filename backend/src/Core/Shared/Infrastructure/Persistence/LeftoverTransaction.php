<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use Doctrine\DBAL\Connection;

/**
 * A transaction that Doctrine still counts after a piece of work has failed (#3082): the rollback of a level failed,
 * mostly because the database had ended everything already. On such a connection the next managed call is refused, and
 * what is written past the port is written at once, statement by statement, with a savepoint that is gone when it is
 * released. So the connection goes; the next statement opens a new one.
 */
final class LeftoverTransaction
{
    /**
     * The rollback on the driver's connection comes first. Somebody else can hold that connection (the session store
     * does in a request), and closing only Doctrine's side would let a transaction that is really still open live on
     * there with its locks, which the next work then waits for.
     */
    public static function end(Connection $connection): void
    {
        if (!$connection->isTransactionActive()) {
            return;
        }

        try {
            $native = $connection->getNativeConnection();

            if ($native instanceof \PDO && $native->inTransaction()) {
                $native->rollBack();
            }
        } catch (\Throwable) {
            // A lost connection. It goes now anyway.
        }
        $connection->close();
    }
}
