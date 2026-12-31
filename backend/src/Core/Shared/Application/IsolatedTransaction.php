<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * A writing transaction that stands alone, for work of others in a row: whatever fails in one piece, the next one starts on
 * sound ground (#2811). Everything else uses `Transaction`, where a failure belongs to the caller.
 */
interface IsolatedTransaction
{
    /**
     * Runs the work in a writing transaction of its own and returns its failure, if there is one. After every attempt, successful
     * or not, the next one finds exactly the state that the first one found: connection, transaction, entity manager and
     * callbacks. So entities read before are detached afterwards, and the caller reads them again. Work that ends without an
     * error but leaves something open has failed too. What was committed before a failure stays. After a success the connection
     * is the same; after a failure it is a new one, without settings that somebody made on the old one.
     *
     * @param callable(): void $work
     *
     * @throws \LogicException inside a transaction or with unwritten changes, or when the state cannot be restored
     */
    public function attempt(callable $work): ?\Throwable;

    /**
     * The same for work that takes its own locks and opens its own transactions, such as the erasure of one account.
     *
     * @param callable(): void $work
     *
     * @throws \LogicException as above
     */
    public function contain(callable $work): ?\Throwable;
}
