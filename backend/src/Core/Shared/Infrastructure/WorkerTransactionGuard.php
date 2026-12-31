<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure;

use App\Core\Shared\Infrastructure\Persistence\LeftoverTransaction;
use Doctrine\DBAL\Connection;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Middleware\MiddlewareInterface;
use Symfony\Component\Messenger\Middleware\StackInterface;
use Symfony\Component\Messenger\Stamp\ConsumedByWorkerStamp;

/**
 * After a message that a worker took from a queue has failed, its connection counts no transaction (#3082).
 *
 * It still does when a deadlock on MariaDB ended the transaction below a level that was opened past the port
 * (`Connection::transactional`, `wrapInTransaction`, a flush): the rollback to the savepoint of that level fails, and
 * Doctrine goes on counting it. The worker would use the same connection to store the retry and for every following
 * message, and what is written on it is written at once, statement by statement, and reported as failed when its
 * savepoint is released. So the connection is closed here, before the worker stores the retry; the next statement
 * opens a new one.
 *
 * Only for a message from a queue: one that is handled at once inside a request runs in the transaction of its use
 * case, which is rightly still open when the handler fails.
 */
final readonly class WorkerTransactionGuard implements MiddlewareInterface
{
    public function __construct(private Connection $connection)
    {
    }

    #[\Override]
    public function handle(Envelope $envelope, StackInterface $stack): Envelope
    {
        try {
            return $stack->next()->handle($envelope, $stack);
        } catch (\Throwable $failure) {
            if ($envelope->last(ConsumedByWorkerStamp::class) instanceof ConsumedByWorkerStamp) {
                LeftoverTransaction::end($this->connection);
            }

            throw $failure;
        }
    }
}
