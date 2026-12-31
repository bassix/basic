<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Shared\Infrastructure\Persistence\Contention;
use Symfony\Component\Lock\Exception\LockAcquiringException;
use Symfony\Component\Lock\Exception\LockConflictedException;

/**
 * Names the cause of a refused demo set import (#1537). `store_unavailable` alone does not say which store was busy; the
 * cause is read from the type of the exception chain and answered with a fixed phrase, never with the text of an exception
 * (it could carry a path or a statement), so it may be printed to the operator.
 */
final class DemoSetFailure
{
    public static function cause(\Throwable $error): ?string
    {
        for ($current = $error; $current instanceof \Throwable; $current = $current->getPrevious()) {
            // Through the helper of #3082: on MariaDB a deadlock can arrive as the failed rollback of a level alone.
            if (Contention::in($current)) {
                return 'the database was busy: another process (the worker or a request) held its write lock while a step of the import needed it';
            }

            if ($current instanceof LockAcquiringException || $current instanceof LockConflictedException) {
                return 'a lock of the application was held by another process while a step of the import needed it';
            }
        }

        return null;
    }
}
