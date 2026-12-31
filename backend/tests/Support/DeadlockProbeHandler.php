<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Connection;

/** The handler of DeadlockProbe on the ordinary worker (registered for the tests in config/services.yaml). */
final readonly class DeadlockProbeHandler
{
    public function __construct(private Connection $db)
    {
    }

    public function __invoke(DeadlockProbe $probe): void
    {
        if (DeadlockProbe::END === $probe->task) {
            // Two levels past the port. The database ends the whole transaction while the inner one runs, as MariaDB does
            // to the victim of a deadlock, so the rollback to the savepoint of the inner level fails.
            $this->db->transactional(function (): void {
                $this->db->transactional(function (): never {
                    $native = $this->db->getNativeConnection();
                    \assert($native instanceof \PDO);
                    $native->exec('ROLLBACK');

                    throw new \DomainException('the transaction was ended');
                });
            });
        }

        // Work as code past the port does it: a level of its own, released at the end.
        $this->db->transactional(fn (): int|string => $this->db->insert('rate_limit_states', ['id' => $probe->task, 'state' => 'written', 'expires_at' => 2_000_000_000]));
    }
}
