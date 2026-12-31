<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Persistence;

use App\Core\Contact\Domain\ContactRequestStatus;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Types\Types;

/** Serializes child creation with deletion on the parent row, until the caller's transaction commits. */
final readonly class ContactMutationLock
{
    public function __construct(private Connection $connection)
    {
    }

    /** The parent lock serializes both child tables, including imports and nested send/status transactions. */
    public function nextOrder(string $id): int
    {
        if (!$this->acquire($id)) {
            throw new \App\Core\Contact\Application\UnknownContactRequest();
        }
        // Atomic increment reads the current row even under MariaDB REPEATABLE READ.
        $this->connection->createQueryBuilder()->update('contact_request')->set('thread_order', 'thread_order + 1')->where('id = :id')->setParameter('id', $id)->executeStatement();

        return (int) $this->connection->createQueryBuilder()->select('thread_order')->from('contact_request')->where('id = :id')->setParameter('id', $id)->executeQuery()->fetchOne();
    }

    public function acquire(string $id, ?\DateTimeImmutable $spamBefore = null): bool
    {
        if (!$this->connection->isTransactionActive()) {
            throw new \LogicException('Contact mutations require a writing transaction.');
        }
        $query = $this->connection->createQueryBuilder()->select('id')->from('contact_request')->where('id = :id')->setParameter('id', $id);

        if ($spamBefore instanceof \DateTimeImmutable) {
            // Apply eligibility to the current locking read itself, not an older ORM/MVCC snapshot.
            $query->andWhere('status = :status')->andWhere('COALESCE(restored_at, created_at) < :before')
                ->setParameter('status', ContactRequestStatus::Spam->value)->setParameter('before', $spamBefore, Types::DATETIME_IMMUTABLE);
        }

        // SQLite's runWriting() obtains its writer lease at BEGIN; server engines use a current locking read.
        if (!$this->connection->getDatabasePlatform() instanceof SQLitePlatform) {
            $query->forUpdate();
        }

        return false !== $query->executeQuery()->fetchOne();
    }
}
