<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Identity\Application\PasswordResetRequests;
use App\Core\Identity\Domain\PasswordResetRequest;
use App\Core\Identity\Domain\ResetMailRecord;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrinePasswordResetRequests implements PasswordResetRequests
{
    private const int EXPORT_BATCH_SIZE = 100;

    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function add(PasswordResetRequest $request): void
    {
        $this->em->persist($request);
        $this->em->persist(new ResetMailRecord($request->id, $request->userId));
    }

    public function mailRecordIds(string $userId): iterable
    {
        $query = $this->em->createQuery('SELECT r.id FROM ' . PasswordResetRequest::class
            . ' r WHERE r.userId = :user ORDER BY r.createdAt, r.id')
            ->setParameter('user', $userId)
            ->setMaxResults(self::EXPORT_BATCH_SIZE);

        for ($offset = 0;; $offset += self::EXPORT_BATCH_SIZE) {
            $rows = $query->setFirstResult($offset)->getArrayResult();

            foreach ($rows as $row) {
                yield $row['id'];
            }

            if (count($rows) < self::EXPORT_BATCH_SIZE) {
                return;
            }
        }
    }

    public function save(PasswordResetRequest $request): void
    {
        $this->em->persist($request);
        $this->em->flush();
    }

    public function byTokenHash(string $tokenHash): ?PasswordResetRequest
    {
        $id = $this->em->createQuery('SELECT r.id FROM ' . PasswordResetRequest::class . ' r WHERE r.tokenHash = :hash')
            ->setParameter('hash', $tokenHash)
            ->getOneOrNullResult()['id'] ?? null;

        if (!\is_string($id)) {
            return null;
        }

        return $this->byId($id);
    }

    public function byId(string $id): ?PasswordResetRequest
    {
        // A kept object may be outdated by another process; readonly properties forbid refresh().
        $known = $this->em->getUnitOfWork()->tryGetById($id, PasswordResetRequest::class);

        if ($known instanceof PasswordResetRequest) {
            $this->em->detach($known);
        }

        return $this->em->find(PasswordResetRequest::class, $id);
    }

    public function deleteFor(string $userId): void
    {
        $this->em->createQuery('DELETE FROM ' . PasswordResetRequest::class . ' r WHERE r.userId = :user')->setParameter('user', $userId)->execute();
    }

    public function requestedSince(string $userId, \DateTimeImmutable $since): bool
    {
        $entry = str_starts_with($userId, 'account:') ? 'account' : 'admin';
        $userId = str_starts_with($userId, 'account:') ? substr($userId, 8) : $userId;

        return 0 < (int) $this->em->createQuery('SELECT COUNT(r.id) FROM '
            . PasswordResetRequest::class
            . ' r WHERE r.userId = :user AND r.createdAt >= :since AND r.entry = :entry')
            ->setParameter('user', $userId)->setParameter('entry', $entry)
            ->setParameter('since', $since, 'datetime_immutable')
            ->getSingleScalarResult();
    }

    public function invalidateFor(string $userId, \DateTimeImmutable $at): void
    {
        $this->em->createQuery('UPDATE ' . PasswordResetRequest::class . ' r SET r.usedAt = :at WHERE r.userId = :user AND r.usedAt IS NULL')
            ->setParameter('at', $at, 'datetime_immutable')
            ->setParameter('user', $userId)
            ->execute();
    }
}
