<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\BulkMailPolicy;
use App\Core\Mail\Application\MailDeliveryReports;
use App\Core\Mail\Domain\MailDeliveryReport;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

final readonly class DoctrineMailDeliveryReports implements MailDeliveryReports
{
    public const int NONTERMINAL_LIMIT = 20;

    public function __construct(private EntityManagerInterface $em, private BulkMailPolicy $bulk, private MailEventRecorder $events, #[Autowire(service: 'app.limiter_lock_factory')] private LockFactory $locks)
    {
    }

    public function add(MailDeliveryReport $report): bool
    {
        $lock = $this->locks->createLock('mail_reports-' . $report->intentId, 30);
        $lock->acquire(true);

        try {
            if ($this->hasHard($report->intentId) || $this->em->getRepository(MailDeliveryReport::class)->findOneBy(['reportHash' => $report->reportHash]) instanceof MailDeliveryReport) {
                return false;
            }

            // Unique policy/delay reports must not grow storage forever. A later hard bounce always has its own slot.
            if (MailDeliveryReport::HARD !== $report->outcome && $this->em->getRepository(MailDeliveryReport::class)->count(['intentId' => $report->intentId]) >= self::NONTERMINAL_LIMIT) {
                return false;
            }
            $this->em->persist($report);
            $this->em->flush();
            $this->events->record($report->intentId, 'delivery', MailDeliveryReport::HARD === $report->outcome ? 'bounced' : $report->outcome, $report->statusCode);

            return true;
        } finally {
            $lock->release();
        }
    }

    public function hasHard(string $intentId): bool
    {
        return $this->em->getRepository(MailDeliveryReport::class)->findOneBy(['intentId' => $intentId, 'outcome' => MailDeliveryReport::HARD]) instanceof MailDeliveryReport;
    }

    public function hardIntentsSince(string $address, \DateTimeImmutable $since): int
    {
        return (int) $this->em->createQuery('SELECT COUNT(DISTINCT r.intentId) FROM ' . MailDeliveryReport::class . ' r, ' . MailIntent::class . ' i WHERE i.id = r.intentId AND r.address = :address AND r.outcome = :hard AND LOWER(i.address) = :address AND i.createdAt >= :since')
            ->setParameter('address', strtolower($address))->setParameter('hard', MailDeliveryReport::HARD)->setParameter('since', $since)->getSingleScalarResult();
    }

    public function bulkBurst(int $window, ?\DateTimeImmutable $after): array
    {
        /** @var list<array{id:string}> $rows */
        $rows = $this->em->createQuery('SELECT i.id FROM ' . MailIntent::class . ' i WHERE i.occasion = :kind AND i.status = :accepted ORDER BY i.acceptedAt DESC, i.id DESC')
            ->setParameter('kind', $this->bulk->occasion())->setParameter('accepted', MailIntentStatus::Accepted)->setMaxResults($window)->getArrayResult();

        if ([] === $rows) {
            return ['hard' => 0, 'sent' => 0];
        }
        $query = 'SELECT COUNT(DISTINCT r.intentId) FROM ' . MailDeliveryReport::class . ' r WHERE r.intentId IN (:ids) AND r.outcome = :hard' . ($after instanceof \DateTimeImmutable ? ' AND r.receivedAt > :after' : '');
        $count = $this->em->createQuery($query)->setParameter('ids', array_column($rows, 'id'))->setParameter('hard', MailDeliveryReport::HARD);

        if ($after instanceof \DateTimeImmutable) {
            $count->setParameter('after', $after);
        }

        return ['hard' => (int) $count->getSingleScalarResult(), 'sent' => \count($rows)];
    }

    public function purgeBefore(\DateTimeImmutable $before): int
    {
        return (int) $this->em->createQuery('DELETE FROM ' . MailDeliveryReport::class . ' r WHERE r.receivedAt < :before')->setParameter('before', $before)->execute();
    }
}
