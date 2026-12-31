<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Identity\Application\Invitations;
use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineInvitations implements Invitations
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function add(Invitation $invitation): void
    {
        $this->em->persist($invitation);
    }

    public function confirmedAt(string $userId): ?\DateTimeImmutable
    {
        $date = $this->em->createQuery('SELECT MIN(i.acceptedAt) FROM ' . Invitation::class
            . ' i WHERE i.userId = :user AND i.purpose IN (:purposes)')
            ->setParameter('user', $userId)
            ->setParameter('purposes', ['confirm', 'invite'])
            ->getSingleScalarResult();

        return is_string($date) ? new \DateTimeImmutable($date, new \DateTimeZone('UTC')) : null;
    }

    public function emailChangeConfirmed(string $recordId, string $userId): bool
    {
        return 0 < (int) $this->em->createQuery('SELECT COUNT(i.id) FROM ' . Invitation::class
            . ' i WHERE i.id = :record AND i.userId = :user AND i.purpose = :purpose AND i.acceptedAt IS NOT NULL')
            ->setParameter('record', $recordId)
            ->setParameter('user', $userId)
            ->setParameter('purpose', LinkPurpose::EmailChange->value)
            ->getSingleScalarResult();
    }

    public function invitedAt(string $userId): ?\DateTimeImmutable
    {
        $query = $this->em->createQuery('SELECT MAX(i.createdAt) FROM ' . Invitation::class
            . ' i WHERE i.userId = :user AND i.purpose = :purpose');
        $query->setParameter('user', $userId);
        $query->setParameter('purpose', LinkPurpose::Invite->value);
        $date = $query->getSingleScalarResult();

        return is_string($date) ? new \DateTimeImmutable($date, new \DateTimeZone('UTC')) : null;
    }

    public function save(Invitation $invitation): void
    {
        $this->em->persist($invitation);
        $this->em->flush();
    }

    public function byId(string $id): ?Invitation
    {
        // The mail worker runs long: an object it read for an earlier message may be outdated (see byTokenHash()).
        $known = $this->em->getUnitOfWork()->tryGetById($id, Invitation::class);

        if ($known instanceof Invitation) {
            $this->em->detach($known);
        }

        return $this->em->find(Invitation::class, $id);
    }

    public function openFor(string $userId): array
    {
        return $this->em->createQuery('SELECT i FROM ' . Invitation::class . ' i WHERE i.userId = :user AND i.acceptedAt IS NULL AND i.revokedAt IS NULL')
            ->setParameter('user', $userId)->getResult();
    }

    public function deleteFor(string $userId): void
    {
        $this->em->createQuery('DELETE FROM ' . Invitation::class . ' i WHERE i.userId = :user')->setParameter('user', $userId)->execute();
    }

    public function latestFor(string $userId): ?Invitation
    {
        // Ids are UUID v7: within the same second the later invitation has the greater id.
        return $this->em->getRepository(Invitation::class)->findOneBy(['userId' => $userId], ['createdAt' => 'DESC', 'id' => 'DESC']);
    }

    public function byTokenHash(string $tokenHash): ?Invitation
    {
        $id = $this->em->createQuery('SELECT i.id FROM ' . Invitation::class . ' i WHERE i.tokenHash = :hash')
            ->setParameter('hash', $tokenHash)
            ->getOneOrNullResult()['id'] ?? null;

        if (!\is_string($id)) {
            return null;
        }
        // A kept object may be outdated by another process; it is dropped and read again (the readonly properties forbid refresh()).
        $known = $this->em->getUnitOfWork()->tryGetById($id, Invitation::class);

        if ($known instanceof Invitation) {
            $this->em->detach($known);
        }

        return $this->em->find(Invitation::class, $id);
    }
}
