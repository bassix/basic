<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\Subscribers;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberStatus;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineSubscribers implements Subscribers
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function emailsAmong(array $addresses): array
    {
        /** @var list<string> $emails */
        $emails = $this->em->createQuery('SELECT LOWER(s.email) FROM ' . Subscriber::class . ' s WHERE LOWER(s.email) IN (:addresses)')
            ->setParameter('addresses', $addresses, ArrayParameterType::STRING)->getSingleColumnResult();

        return $emails;
    }

    public function byEmail(string $email): ?Subscriber
    {
        return $this->em->getRepository(Subscriber::class)->findOneBy(['email' => mb_strtolower(trim($email))]);
    }

    public function byId(string $id): ?Subscriber
    {
        return $this->em->find(Subscriber::class, $id);
    }

    public function byConfirmHash(string $hash): ?Subscriber
    {
        return $this->em->getRepository(Subscriber::class)->findOneBy(['confirmHash' => $hash]);
    }

    public function save(Subscriber $subscriber): void
    {
        $this->em->persist($subscriber);
        $this->em->flush();
    }

    public function stage(Subscriber $subscriber): void
    {
        $this->em->persist($subscriber);
    }

    public function flushAndClear(): void
    {
        $this->em->flush();
        $this->em->clear();
    }

    public function remove(Subscriber $subscriber): void
    {
        $this->em->remove($subscriber);
        $this->em->flush();
    }

    public function pendingSince(\DateTimeImmutable $before, \DateTimeImmutable $unmailedBefore, \DateTimeImmutable $signupBefore, int $limit, ?string $id = null): array
    {
        $query = $this->em->createQuery('SELECT s FROM ' . Subscriber::class . ' s WHERE s.status = :pending AND s.confirmedAt IS NULL AND ((s.confirmMailedAt IS NOT NULL AND COALESCE(s.restoredAt, s.confirmMailedAt) < :before) OR (s.confirmMailedAt IS NULL AND (COALESCE(s.restoredAt, s.createdAt) < :unmailedBefore OR (COALESCE(s.restoredAt, s.createdAt) < :signupBefore AND NOT EXISTS (SELECT 1 FROM ' . ConsentRecord::class . ' i WHERE i.subscriberId = s.id AND i.source = :import)))))' . (null === $id ? '' : ' AND s.id = :id') . ' ORDER BY s.createdAt ASC')
            ->setParameter('pending', SubscriberStatus::Pending)->setParameter('before', $before)->setParameter('unmailedBefore', $unmailedBefore)->setParameter('signupBefore', $signupBefore)->setParameter('import', ConsentRecord::SOURCE_IMPORT)->setMaxResults($limit);

        if (null !== $id) {
            $cached = $this->byId($id);

            if ($cached instanceof Subscriber) {
                // A fresh hydration preserves readonly value objects; HINT_REFRESH would try to replace them.
                $this->em->detach($cached);
            }
            $query->setParameter('id', $id);
        }

        $rows = [];

        foreach ($query->getResult() as $subscriber) {
            if (!$subscriber instanceof Subscriber) {
                throw new \LogicException('Expected a newsletter subscriber.');
            }
            $rows[] = $subscriber;
        }

        return $rows;
    }

    public function unmailed(int $limit, string $source, ?string $id = null): array
    {
        $dql = 'SELECT s FROM ' . Subscriber::class . ' s
            WHERE s.status = :pending AND s.confirmMailedAt IS NULL
            AND EXISTS (SELECT 1 FROM ' . ConsentRecord::class . ' c WHERE c.subscriberId = s.id AND c.source = :source)';
        $query = $this->em->createQuery($dql . (null === $id ? '' : ' AND s.id = :id') . ' ORDER BY s.createdAt ASC');
        $query->setParameter('pending', SubscriberStatus::Pending);
        $query->setParameter('source', $source);
        $query->setMaxResults($limit);

        if (null !== $id) {
            $cached = $this->em->getUnitOfWork()->tryGetById($id, Subscriber::class);

            if ($cached instanceof Subscriber) {
                $this->em->detach($cached);
            }
            $query->setParameter('id', $id);
        }
        $rows = [];

        foreach ($query->getResult() as $subscriber) {
            if (!$subscriber instanceof Subscriber) {
                throw new \LogicException('Expected a newsletter subscriber.');
            }
            $rows[] = $subscriber;
        }

        return $rows;
    }

    public function mailedSince(\DateTimeImmutable $since, string $source): int
    {
        return (int) $this->em->createQuery('SELECT COUNT(s.id) FROM ' . Subscriber::class . ' s WHERE s.confirmMailedAt > :since AND EXISTS (SELECT 1 FROM ' . ConsentRecord::class . ' c WHERE c.subscriberId = s.id AND c.source = :source)')
            ->setParameter('since', $since)->setParameter('source', $source)->getSingleScalarResult();
    }

    public function countUnmailed(string $source): int
    {
        return (int) $this->em->createQuery('SELECT COUNT(s.id) FROM ' . Subscriber::class . ' s WHERE s.status = :pending AND s.confirmMailedAt IS NULL AND EXISTS (SELECT 1 FROM ' . ConsentRecord::class . ' c WHERE c.subscriberId = s.id AND c.source = :source)')
            ->setParameter('pending', SubscriberStatus::Pending)->setParameter('source', $source)->getSingleScalarResult();
    }

    public function count(): int
    {
        return (int) $this->em->createQuery('SELECT COUNT(s.id) FROM ' . Subscriber::class . ' s WHERE s.status <> :trash')->setParameter('trash', SubscriberStatus::Trash)->getSingleScalarResult();
    }
}
