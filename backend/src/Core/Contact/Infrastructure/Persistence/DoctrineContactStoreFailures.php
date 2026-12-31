<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Persistence;

use App\Core\Contact\Application\ContactStoreFailures;
use App\Core\Shared\Infrastructure\Persistence\Contention;
use Doctrine\DBAL\Exception\ConnectionException;
use Doctrine\DBAL\Exception\RetryableException;

/**
 * A deadlock or a lock that was not free in time, also when only a lost savepoint is left of it (Contention, #3082), or a
 * connection that is gone or was not made, also behind the wrapper of the lock or of Messenger (#3012).
 */
final readonly class DoctrineContactStoreFailures implements ContactStoreFailures
{
    public function isTemporary(\Throwable $failure): bool
    {
        if (Contention::in($failure)) {
            return true;
        }

        for ($link = $failure; $link instanceof \Throwable; $link = $link->getPrevious()) {
            if ($link instanceof RetryableException || $link instanceof ConnectionException) {
                return true;
            }
        }

        return false;
    }
}
