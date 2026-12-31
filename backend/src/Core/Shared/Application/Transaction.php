<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * Runs work atomically on the application's database connection (R-95-51). Own the outer transaction through
 * this port; joining an independently opened database transaction is refused.
 */
interface Transaction
{
    /**
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T
     */
    public function run(callable $work): mixed;

    /**
     * Like run(), but the transaction holds the write lock from its first statement: work that reads and then writes
     * never fails to upgrade a read lock while another process writes (SQLite `BEGIN IMMEDIATE`; MariaDB and PostgreSQL
     * lock per row and begin as usual). Inside a managed outer transaction it joins that same owner.
     *
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T
     */
    public function runWriting(callable $work): mixed;

    /** Register irreversible work only for the successful owning outer commit; rollback discards callbacks. */
    public function afterCommit(callable $callback): void;
}
