<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\NewsletterHolds;
use App\Core\Newsletter\Domain\NewsletterHold;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineNewsletterHolds implements NewsletterHolds
{
    private const string RECOVERY = 'withdrawals';

    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function recoveryHeld(): bool
    {
        return $this->held(self::RECOVERY);
    }

    public function setRecoveryHold(bool $held, \DateTimeImmutable $at, ?string $since = null, ?string $reason = null): void
    {
        $row = $this->em->find(NewsletterHold::class, self::RECOVERY) ?? new NewsletterHold(self::RECOVERY);

        if ($held) {
            $row->hold($at);
        } else {
            $row->resume($at, $since, $reason);
        }
        $this->em->persist($row);
        $this->em->flush();
    }

    public function lastRecoveryDecision(): array
    {
        $row = $this->em->find(NewsletterHold::class, self::RECOVERY);

        if (null === $row?->releaseSince || null === $row->releaseReason) {
            return [];
        }

        return ['releaseSince' => $row->releaseSince, 'releaseReason' => $row->releaseReason];
    }

    public function isHeld(): bool
    {
        return $this->held(NewsletterHold::ID);
    }

    public function hold(\DateTimeImmutable $at): void
    {
        $row = $this->row() ?? new NewsletterHold();
        $row->hold($at);
        $this->em->persist($row);
        $this->em->flush();
    }

    public function resume(\DateTimeImmutable $at): bool
    {
        $row = $this->row();

        if (!$row instanceof NewsletterHold || !$row->isHeld()) {
            return false;
        }
        $row->resume($at);
        $this->em->flush();

        return true;
    }

    public function resumedAt(): ?\DateTimeImmutable
    {
        return $this->row()?->resumedAt();
    }

    private function held(string $id): bool
    {
        // A scalar query, never the managed row: a long-running worker must see a resume made by a web request.
        return 1 === (int) $this->em->createQuery('SELECT COUNT(h.id) FROM ' . NewsletterHold::class . ' h WHERE h.id = :id AND h.held = :held')->setParameter('id', $id)->setParameter('held', true)->getSingleScalarResult();
    }

    private function row(): ?NewsletterHold
    {
        return $this->em->find(NewsletterHold::class, NewsletterHold::ID);
    }
}
