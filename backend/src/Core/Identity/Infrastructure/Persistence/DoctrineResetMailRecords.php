<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Identity\Application\ResetMailRecords;
use App\Core\Identity\Domain\ResetMailRecord;
use Doctrine\DBAL\Query\QueryBuilder;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;

/** Unmarked identity-mail evidence survives revoked credentials and supports erasure before delivery and during replay. */
final readonly class DoctrineResetMailRecords implements ResetMailRecords
{
    private const int BATCH_SIZE = 100;

    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function remember(string $recordId, string $userId, ?string $entry = null): void
    {
        $known = $this->em->find(ResetMailRecord::class, $recordId);

        if ($known instanceof ResetMailRecord) {
            if ($known->userId !== $userId) {
                throw new \LogicException('An identity mail cannot change its erasure owner.');
            }

            return;
        }
        // The entry names the owner table for the orphan check below: without it a notice to a customer account
        // would count as a record whose staff account is gone.
        $this->em->persist(null === $entry ? new ResetMailRecord($recordId, $userId) : new ResetMailRecord($recordId, $userId, $entry));
    }

    public function batchesFor(string $userId): iterable
    {
        $after = '';

        do {
            $rows = $this->em->createQuery('SELECT r.id FROM ' . ResetMailRecord::class
                . ' r WHERE r.userId = :user AND r.id > :after ORDER BY r.id')
                ->setParameter('user', $userId, Types::STRING)
                ->setParameter('after', $after, Types::STRING)
                ->setMaxResults(self::BATCH_SIZE)
                ->getArrayResult();
            $ids = [];

            foreach ($rows as $row) {
                $id = $row['id'];

                if (!is_string($id)) {
                    throw new \LogicException('Invalid reset mail record.');
                }
                $ids[] = $id;
                $after = $id;
            }

            if ([] !== $ids) {
                yield $ids;
            }
        } while (self::BATCH_SIZE === count($ids));
    }

    public function deleteFor(string $userId): void
    {
        $this->em->createQuery('DELETE FROM ' . ResetMailRecord::class . ' r WHERE r.userId = :user')
            ->setParameter('user', $userId, Types::STRING)
            ->execute();
    }

    public function orphanedOwnerOf(string $recordId): ?string
    {
        $owner = $this->orphans()->select('r.user_id')->andWhere('r.id = :id')
            ->setParameter('id', $recordId, Types::STRING)->executeQuery()->fetchOne();

        return is_string($owner) ? $owner : null;
    }

    public function orphanedRecordIds(): iterable
    {
        $after = '';

        do {
            $ids = $this->orphans()->select('r.id')->andWhere('r.id > :after')
                ->setParameter('after', $after, Types::STRING)
                ->orderBy('r.id')->setMaxResults(self::BATCH_SIZE)
                ->executeQuery()->fetchFirstColumn();

            foreach ($ids as $id) {
                if (!is_string($id)) {
                    throw new \LogicException('Invalid reset mail record.');
                }
                $after = $id;

                yield $id;
            }
        } while (self::BATCH_SIZE === count($ids));
    }

    private function orphans(): QueryBuilder
    {
        return $this->em->getConnection()->createQueryBuilder()
            ->from('reset_mail_record', 'r')
            ->leftJoin('r', 'app_user', 'u', "r.entry = 'admin' AND u.id = r.user_id")
            ->leftJoin('r', 'customer_account', 'a', "r.entry = 'account' AND a.id = r.user_id")
            // Notices to an address whose owner has no account (plan 31, table 8.1): a person of a customer, or a registration.
            ->leftJoin('r', 'customer_person', 'p', "r.entry = 'person' AND p.id = r.user_id")
            ->leftJoin('r', 'customer_registration', 's', "r.entry = 'signup' AND s.id = r.user_id")
            ->where("r.entry IN ('admin', 'account', 'person', 'signup') AND u.id IS NULL AND a.id IS NULL AND p.id IS NULL AND s.id IS NULL");
    }
}
