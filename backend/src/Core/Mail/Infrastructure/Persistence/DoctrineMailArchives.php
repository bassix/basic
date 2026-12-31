<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\MailArchives;
use App\Core\Mail\Domain\MailArchive;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineMailArchives implements MailArchives
{
    public function __construct(private EntityManagerInterface $em, private MailEventRecorder $events)
    {
    }

    public function get(string $id): ?MailArchive
    {
        return $this->em->find(MailArchive::class, $id);
    }

    public function claim(string $id, string $worker, \DateTimeImmutable $now, int $timeout): ?MailArchive
    {
        $expired = $now->modify(\sprintf('-%d seconds', $timeout));
        $count = $this->em->createQuery('UPDATE ' . MailArchive::class . ' a SET a.takeovers = CASE WHEN a.status = :storing THEN a.takeovers + 1 ELSE a.takeovers END, a.status = :storing, a.attempts = a.attempts + 1, a.claimedAt = :now, a.claimedBy = :worker WHERE a.id = :id AND (a.status = :pending OR (a.status = :storing AND a.claimedAt <= :expired AND a.takeovers < 1))')
            ->setParameter('storing', 'storing')->setParameter('pending', 'pending')->setParameter('now', $now)->setParameter('worker', $worker)->setParameter('id', $id)->setParameter('expired', $expired)->execute();
        $this->detach($id);
        $archive = $this->get($id);

        if (1 === $count) {
            $this->events->record($id, 'filing', 'storing');

            return $archive;
        }

        if ($archive instanceof MailArchive && 'storing' === $archive->status() && $archive->takeovers() >= 1 && $archive->claimedAt() <= $expired) {
            $owner = $archive->claimedBy();
            $claim = $archive->claimedAt();
            $archive->unknown('claim_expired_twice');

            if (null !== $owner && $claim instanceof \DateTimeImmutable) {
                $this->writeIfOwner($archive, $owner, $claim);
            }
        }

        return null;
    }

    public function writeIfOwner(MailArchive $archive, string $worker, \DateTimeImmutable $claimedAt): bool
    {
        $count = $this->em->createQuery('UPDATE ' . MailArchive::class . ' a SET a.status = :status, a.attempts = :attempts, a.appendAttempts = :appendAttempts, a.takeovers = :takeovers, a.claimedAt = :newClaimedAt, a.claimedBy = :newClaimedBy, a.uidValidity = :uidValidity, a.uid = :uid, a.failureReason = :reason, a.storedAt = :storedAt WHERE a.id = :id AND a.status = :storing AND a.claimedBy = :worker AND a.claimedAt = :claimedAt')
            ->setParameter('status', $archive->status())->setParameter('attempts', $archive->attempts())->setParameter('appendAttempts', $archive->appendAttempts())
            ->setParameter('takeovers', $archive->takeovers())->setParameter('newClaimedAt', $archive->claimedAt())->setParameter('newClaimedBy', $archive->claimedBy())
            ->setParameter('uidValidity', $archive->uidValidity())->setParameter('uid', $archive->uid())->setParameter('reason', $archive->failureReason())
            ->setParameter('storedAt', $archive->storedAt())->setParameter('id', $archive->id)->setParameter('storing', 'storing')->setParameter('worker', $worker)->setParameter('claimedAt', $claimedAt)->execute();
        $this->em->detach($archive);

        if (1 === $count) {
            $this->events->record($archive->intentId, 'filing', $archive->status(), $archive->failureReason());
        }

        return 1 === $count;
    }

    public function retry(MailArchive $archive): bool
    {
        $status = $archive->status();
        $archive->restart();
        $count = $this->em->createQuery('UPDATE ' . MailArchive::class . ' a SET a.status = :pending, a.attempts = 0, a.takeovers = 0, a.failureReason = NULL WHERE a.id = :id AND a.status = :status')
            ->setParameter('pending', 'pending')->setParameter('id', $archive->id)->setParameter('status', $status)->execute();
        $this->em->detach($archive);

        if (1 === $count) {
            $this->events->record($archive->intentId, 'filing', 'pending', 'manual_retry');
        }

        return 1 === $count;
    }

    public function backlog(): int
    {
        return (int) $this->em->createQuery('SELECT COUNT(a.id) FROM ' . MailArchive::class . ' a WHERE a.status IN (:states)')
            ->setParameter('states', ['pending', 'storing', 'failed', 'unknown'])->getSingleScalarResult();
    }

    private function detach(string $id): void
    {
        $stale = $this->em->getUnitOfWork()->tryGetById($id, MailArchive::class);

        if ($stale instanceof MailArchive) {
            $this->em->detach($stale);
        }
    }
}
