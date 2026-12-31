<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\NewsletterLists;
use App\Core\Newsletter\Domain\ListMembership;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberStatus;
use Doctrine\DBAL\LockMode;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

final readonly class DoctrineNewsletterLists implements NewsletterLists
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function all(): array
    {
        /** @var list<NewsletterList> $rows */
        $rows = $this->em->createQuery('SELECT l FROM ' . NewsletterList::class . ' l ORDER BY l.key ASC')->getResult();

        return $rows;
    }

    public function byId(string $id): ?NewsletterList
    {
        return $this->em->find(NewsletterList::class, $id);
    }

    public function byIdForWriting(string $id): ?NewsletterList
    {
        // A scalar query always checks the database, even when find() would return a previously managed list.
        $rows = $this->em->createQuery('SELECT l.id FROM ' . NewsletterList::class . ' l WHERE l.id = :id')
            ->setParameter('id', $id)->setLockMode(LockMode::PESSIMISTIC_WRITE)->getArrayResult();

        return [] === $rows ? null : $this->byId($id);
    }

    public function byKey(string $key): ?NewsletterList
    {
        return $this->em->getRepository(NewsletterList::class)->findOneBy(['key' => $key]);
    }

    public function save(NewsletterList $list): void
    {
        $this->em->persist($list);
        $this->em->flush();
    }

    public function remove(NewsletterList $list): void
    {
        $this->em->createQuery('DELETE FROM ' . ListMembership::class . ' m WHERE m.listId = :id')->setParameter('id', $list->id)->execute();
        $this->em->remove($list);
        $this->em->flush();
    }

    public function counts(): array
    {
        $counts = [];

        /** @var list<array{listId: string, members: numeric-string|int}> $rows */
        $rows = $this->em->createQuery('SELECT m.listId AS listId, COUNT(m.id) AS members FROM ' . ListMembership::class . ' m WHERE EXISTS (SELECT 1 FROM ' . Subscriber::class . ' s WHERE s.id = m.subscriberId AND s.status <> :trash) GROUP BY m.listId')->setParameter('trash', SubscriberStatus::Trash)->getArrayResult();

        foreach ($rows as $row) {
            $counts[$row['listId']] = ['members' => (int) $row['members'], 'confirmed' => 0];
        }

        /** @var list<array{listId: string, confirmed: numeric-string|int}> $rows */
        $rows = $this->em->createQuery('SELECT m.listId AS listId, COUNT(m.id) AS confirmed FROM ' . ListMembership::class . ' m WHERE EXISTS (SELECT 1 FROM ' . Subscriber::class . ' s WHERE s.id = m.subscriberId AND s.status = :status) GROUP BY m.listId')
            ->setParameter('status', SubscriberStatus::Confirmed)->getArrayResult();

        foreach ($rows as $row) {
            $counts[$row['listId']] = ['members' => $counts[$row['listId']]['members'] ?? 0, 'confirmed' => (int) $row['confirmed']];
        }

        return $counts;
    }

    public function listsOf(string $subscriberId): array
    {
        /** @var list<array{listId: string}> $rows */
        $rows = $this->em->createQuery('SELECT m.listId AS listId FROM ' . ListMembership::class . ' m WHERE m.subscriberId = :s ORDER BY m.listId ASC')->setParameter('s', $subscriberId)->getArrayResult();

        return array_column($rows, 'listId');
    }

    /** @param list<string> $listIds */
    public function replace(string $subscriberId, array $listIds, \DateTimeImmutable $now): void
    {
        $current = $this->listsOf($subscriberId);

        foreach (array_diff($current, $listIds) as $removed) {
            $this->em->createQuery('DELETE FROM ' . ListMembership::class . ' m WHERE m.listId = :l AND m.subscriberId = :s')->setParameter('l', $removed)->setParameter('s', $subscriberId)->execute();
        }

        foreach (array_diff($listIds, $current) as $added) {
            $this->stage($added, $subscriberId, $now);
        }
        $this->em->flush();
    }

    public function stage(string $listId, string $subscriberId, \DateTimeImmutable $now): void
    {
        $this->em->persist(new ListMembership(Uuid::v7()->toRfc4122(), $listId, $subscriberId, $now));
    }

    public function removeOfSubscriber(string $subscriberId): void
    {
        $this->em->createQuery('DELETE FROM ' . ListMembership::class . ' m WHERE m.subscriberId = :s')->setParameter('s', $subscriberId)->execute();
    }
}
