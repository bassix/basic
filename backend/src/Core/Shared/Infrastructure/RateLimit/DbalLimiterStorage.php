<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\RateLimit;

use App\Core\Shared\Application\AntiSpam\BudgetWindow;
use App\Core\Shared\Infrastructure\Persistence\Contention;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception as DatabaseFailure;
use Symfony\Component\RateLimiter\LimiterStateInterface;
use Symfony\Component\RateLimiter\Policy\SlidingWindow;
use Symfony\Component\RateLimiter\Policy\Window;
use Symfony\Component\RateLimiter\Storage\StorageInterface;

/**
 * Limiter state in the database (table `rate_limit_states`), shared by every PHP process and host. Unlike Symfony's
 * cache storage it never mistakes a failed read or write for a missing key: every DBAL error or corrupt row is an
 * exception, which the caller answers with 503 (fail closed). Read-modify-write of one key is serialized by the
 * limiter's lock. Expired rows are removed on every save, apart from the key's own replacement, so concurrent saves of
 * different keys do not lock each other's ranges (a deadlock victim is retried).
 */
final readonly class DbalLimiterStorage implements StorageInterface
{
    private const string TABLE = 'rate_limit_states';

    private const int ATTEMPTS = 3;

    public function __construct(private Connection $connection)
    {
    }

    public function save(LimiterStateInterface $limiterState): void
    {
        $id = sha1($limiterState->getId());
        $now = time();
        $values = ['id' => $id, 'state' => base64_encode(serialize($limiterState)), 'expires_at' => $now + (int) ceil($limiterState->getExpirationTime() ?? 86400 * 365)];

        // Replacing one key locks only that key; MariaDB may still pick it as the victim of a gap-lock deadlock with a
        // save of a neighbouring key, which is retried a few times before the error reaches the caller.
        for ($attempt = 1;; ++$attempt) {
            try {
                $this->connection->transactional(static function (Connection $connection) use ($id, $values): void {
                    $connection->createQueryBuilder()->delete(self::TABLE)->where('id = :id')->setParameter('id', $id)->executeStatement();
                    $connection->insert(self::TABLE, $values);
                });

                break;
            } catch (DatabaseFailure $failure) {
                if ($attempt >= self::ATTEMPTS || $this->connection->isTransactionActive() || !Contention::in($failure)) {
                    throw $failure;
                }
                usleep(random_int(1_000, 20_000) * $attempt);
            }
        }

        try {
            $this->connection->createQueryBuilder()->delete(self::TABLE)->where('expires_at < :now')->setParameter('now', $now)->executeStatement();
        } catch (DatabaseFailure $failure) {
            // Collecting expired rows of other keys is housekeeping: a lost race leaves them for the next save. Not so inside
            // a transaction of the caller: MariaDB has ended the whole of it with this deadlock, and whoever went on would
            // write the rest statement by statement, without what came before (#3082).
            // Every other failure of the database is one here as well.
            if ($this->connection->isTransactionActive() || !Contention::in($failure)) {
                throw $failure;
            }
        }
    }

    public function fetch(string $limiterStateId): ?LimiterStateInterface
    {
        $row = $this->connection->createQueryBuilder()->select('state')->from(self::TABLE)
            ->where('id = :id AND expires_at >= :now')->setParameter('id', sha1($limiterStateId))->setParameter('now', time())
            ->executeQuery()->fetchOne();

        if (false === $row) {
            return null;
        }

        $state = \is_string($row) ? $this->decode($row) : null;

        return $state instanceof LimiterStateInterface ? $state : throw new \RuntimeException('The stored limiter state is corrupt.');
    }

    public function delete(string $limiterStateId): void
    {
        $this->connection->createQueryBuilder()->delete(self::TABLE)->where('id = :id')->setParameter('id', sha1($limiterStateId))->executeStatement();
    }

    /**
     * An empty, non-base64 or unreadable value is no state: the caller turns it into an error (never into a miss, which
     * would reset the limit). PHP 8.6 warns on unserialize('') where 8.5 stays silent, and every other unreadable value
     * warns on both, so the value is checked first and the remaining warning becomes the deliberate null here.
     */
    private function decode(string $row): mixed
    {
        $serialized = base64_decode($row, true);

        if (false === $serialized || '' === $serialized) {
            return null;
        }

        set_error_handler(static fn (): bool => true);

        try {
            return unserialize($serialized, ['allowed_classes' => [Window::class, SlidingWindow::class, BudgetWindow::class]]);
        } finally {
            restore_error_handler();
        }
    }
}
