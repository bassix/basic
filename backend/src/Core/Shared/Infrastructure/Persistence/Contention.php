<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use Doctrine\DBAL\Exception as DatabaseFailure;
use Doctrine\DBAL\Exception\DriverException;
use Doctrine\DBAL\Exception\RetryableException;
use Symfony\Component\Messenger\Exception\HandlerFailedException;
use Symfony\Component\Messenger\Exception\TransportException;

/**
 * Whether the database ended a piece of work for another writer: a deadlock, or a lock wait that ran out (#3082).
 *
 * Its failure does not always say so by its class. Doctrine rolls a transaction level back in a `finally`; when that
 * rollback fails as well, its error is the one that travels on, and PHP hangs the first one to the end of its chain. On
 * MariaDB that is the rule for a level opened inside a transaction: the victim of a deadlock has lost the whole
 * transaction with its savepoints, so the rollback to the savepoint of the level fails ("SAVEPOINT DOCTRINE_2 does not
 * exist"). So the chain of a failure of the database is read, not only its class.
 *
 * Two things more are read, both narrowly:
 *
 * - A message stored in the queue inside a transaction. Messenger's Doctrine transport opens a level for the insert and
 *   rolls it back in a `catch`, so a deadlock at that insert is not even kept in the chain on MariaDB: what arrives is
 *   the failed rollback alone, wrapped in Messenger's `TransportException`, and around that a `HandlerFailedException`
 *   when a handler of an event sent it. Those two wrappers are looked through, and only down to a failure of the
 *   database: a transport or a handler that failed for another reason is never contention.
 * - The savepoint of a level of Doctrine that is gone (`DOCTRINE_2`, `DOCTRINE_3`, ...: MariaDB 1305, PostgreSQL 3B001,
 *   SQLite "no such savepoint"). The database has ended the transaction below that level, so nothing of it was written,
 *   and that is all a caller needs to know to answer "busy" or to run the work again. Only this error and only a
 *   savepoint of that name: another savepoint, or a procedure that does not exist, is a fault and stays one.
 *
 * A failure of the application is never one, whatever its chain holds: a refusal that already answers a deadlock stays
 * the answer it is.
 */
final class Contention
{
    /** MariaDB and MySQL: "%s %s does not exist", here "SAVEPOINT DOCTRINE_2 does not exist". */
    private const int NO_SUCH_ROUTINE_OR_SAVEPOINT = 1305;

    /** PostgreSQL: invalid savepoint specification. */
    private const string INVALID_SAVEPOINT = '3B001';

    /** The name Doctrine gives the savepoint of a level, behind the word every engine uses in its message. */
    private const string SAVEPOINT_OF_A_LEVEL = '/\bsavepoint\b.*\bDOCTRINE_\d+\b/i';

    public static function in(\Throwable $failure): bool
    {
        for ($link = self::ofTheDatabase($failure); $link instanceof \Throwable; $link = $link->getPrevious()) {
            if ($link instanceof RetryableException || self::lostTheSavepointOfALevel($link)) {
                return true;
            }
        }

        return false;
    }

    /**
     * The deadlock or the lock timeout itself when a failure of the database only covers it, otherwise the failure as
     * it is. A wrapper of Messenger stays what it is: who catches it, still does.
     */
    public static function uncovered(\Throwable $failure): \Throwable
    {
        if (!$failure instanceof DatabaseFailure) {
            return $failure;
        }

        for ($link = $failure; $link instanceof \Throwable; $link = $link->getPrevious()) {
            if ($link instanceof RetryableException) {
                return $link;
            }
        }

        return $failure;
    }

    /** The failure of the database itself, or the one right below the wrappers of Messenger; none for everything else. */
    private static function ofTheDatabase(\Throwable $failure): ?DatabaseFailure
    {
        while ($failure instanceof TransportException || $failure instanceof HandlerFailedException) {
            $failure = $failure->getPrevious();
        }

        return $failure instanceof DatabaseFailure ? $failure : null;
    }

    private static function lostTheSavepointOfALevel(\Throwable $link): bool
    {
        if (!$link instanceof DriverException || 1 !== preg_match(self::SAVEPOINT_OF_A_LEVEL, $link->getMessage())) {
            return false;
        }

        return self::NO_SUCH_ROUTINE_OR_SAVEPOINT === $link->getCode()
            || self::INVALID_SAVEPOINT === $link->getSQLState()
            || false !== stripos($link->getMessage(), 'no such savepoint');
    }
}
