<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\CampaignAudience;
use App\Core\Newsletter\Application\CampaignTarget;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\ListMembership;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberStatus;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Query;

final readonly class DoctrineCampaignAudience implements CampaignAudience
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function perLocale(CampaignTarget $target): array
    {
        $counts = [];

        /** @var list<array{locale: string, n: numeric-string|int}> $rows */
        $rows = $this->query('SELECT s.locale AS locale, COUNT(s.id) AS n FROM ' . Subscriber::class . ' s WHERE ' . $this->where($target) . ' GROUP BY s.locale', $target)->getArrayResult();

        foreach ($rows as $row) {
            $counts[$row['locale']] = (int) $row['n'];
        }
        ksort($counts);

        return $counts;
    }

    public function isConfirmed(string $subscriberId, CampaignTarget $target = new CampaignTarget()): bool
    {
        return (int) $this->query('SELECT COUNT(s.id) FROM ' . Subscriber::class . ' s WHERE s.id = :id AND ' . $this->where($target), $target)
            ->setParameter('id', $subscriberId)->getSingleScalarResult() > 0;
    }

    public function isTrashedAddress(string $address): bool
    {
        return (int) $this->em->createQuery('SELECT COUNT(s.id) FROM ' . Subscriber::class . ' s WHERE s.email = :email AND s.status = :trash')
            ->setParameter('email', mb_strtolower(trim($address)))->setParameter('trash', SubscriberStatus::Trash)->getSingleScalarResult() > 0;
    }

    public function isDemoAddress(string $address): bool
    {
        return (int) $this->em->createQuery('SELECT COUNT(s.id) FROM ' . Subscriber::class . ' s WHERE s.email = :email AND EXISTS (SELECT 1 FROM ' . ConsentRecord::class . ' demo WHERE demo.subscriberId = s.id AND demo.source = :demo)')
            ->setParameter('email', mb_strtolower(trim($address)))->setParameter('demo', ConsentRecord::SOURCE_DEMO)->getSingleScalarResult() > 0;
    }

    public function after(string $cursor, int $limit, CampaignTarget $target): array
    {
        /** @var list<array{id: string, email: string, locale: string, name: ?string}> $rows */
        $rows = $this->query('SELECT s.id AS id, s.email AS email, s.locale AS locale, s.name AS name FROM ' . Subscriber::class . ' s WHERE s.id > :cursor AND ' . $this->where($target) . ' ORDER BY s.id ASC', $target)
            ->setParameter('cursor', $cursor)->setMaxResults($limit)->getArrayResult();

        return $rows;
    }

    /** The one place that decides who is selectable: `confirmed` always, then the lists (any of them) and the criteria. */
    private function where(CampaignTarget $target): string
    {
        $conditions = ['s.status = :confirmed', $this->notDemo()];

        if ([] !== $target->lists) {
            $conditions[] = 'EXISTS (SELECT 1 FROM ' . ListMembership::class . ' ml WHERE ml.subscriberId = s.id AND ml.listId IN (:lists))';
        }
        $criteria = $target->criteria;

        if (isset($criteria['list'])) {
            $conditions[] = 'EXISTS (SELECT 1 FROM ' . ListMembership::class . ' mc WHERE mc.subscriberId = s.id AND mc.listId = :list)';
        }

        if (isset($criteria['locale'])) {
            $conditions[] = 's.locale = :locale';
        }

        if (isset($criteria['source'])) {
            $conditions[] = 'EXISTS (SELECT 1 FROM ' . ConsentRecord::class . ' c WHERE c.subscriberId = s.id AND c.source = :source)';
        }

        if (isset($criteria['from'])) {
            $conditions[] = 's.createdAt >= :from';
        }

        if (isset($criteria['to'])) {
            $conditions[] = 's.createdAt < :to';
        }

        return implode(' AND ', $conditions);
    }

    /** @return Query<mixed, mixed> */
    private function query(string $dql, CampaignTarget $target): Query
    {
        $query = $this->em->createQuery($dql)->setParameter('confirmed', SubscriberStatus::Confirmed)->setParameter('demo', ConsentRecord::SOURCE_DEMO);
        $criteria = $target->criteria;

        if ([] !== $target->lists) {
            $query->setParameter('lists', $target->lists);
        }

        foreach (['list', 'locale', 'source'] as $name) {
            if (isset($criteria[$name])) {
                $query->setParameter($name, $criteria[$name]);
            }
        }

        // The signed-up-between days are inclusive: `to` is the start of the next day, as in the subscriber filter.
        if (isset($criteria['from'])) {
            $query->setParameter('from', new \DateTimeImmutable($criteria['from'] . ' 00:00:00', new \DateTimeZone('UTC')));
        }

        if (isset($criteria['to'])) {
            $query->setParameter('to', new \DateTimeImmutable($criteria['to'] . ' 00:00:00', new \DateTimeZone('UTC'))->modify('+1 day'));
        }

        return $query;
    }

    private function notDemo(): string
    {
        return 'NOT EXISTS (SELECT 1 FROM ' . ConsentRecord::class . ' demo WHERE demo.subscriberId = s.id AND demo.source = :demo)';
    }
}
