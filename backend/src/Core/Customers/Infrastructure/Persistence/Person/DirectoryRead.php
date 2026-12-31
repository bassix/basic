<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence\Person;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;

/** Avoid a full inner index scan per owner after PostgreSQL analyses empty tables. */
final class DirectoryRead
{
    /**
     * @template T of array
     *
     * @param \Closure(): T $read
     *
     * @return T
     */
    public static function rows(Connection $db, \Closure $read): array
    {
        if (!$db->getDatabasePlatform() instanceof PostgreSQLPlatform) {
            return $read();
        }

        // Even at 10,000 owners the equality joins can hash or merge each input once.
        // The single totals row still needs a loop. Its planner penalty can trigger costly JIT.
        $db->beginTransaction();

        try {
            $db->executeStatement('SET LOCAL enable_nestloop = off');
            $db->executeStatement('SET LOCAL jit = off');

            return $read();
        } finally {
            // Only reads run here. Restore both settings at the savepoint even if a caller
            // already owns the transaction or PostgreSQL cancelled the statement.
            $db->rollBack();
        }
    }
}
