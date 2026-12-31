<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\CampaignRecipients;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\Subscriber;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineCampaignRecipients implements CampaignRecipients
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function add(CampaignRecipient $recipient): void
    {
        $this->em->persist($recipient);
    }

    public function exists(string $campaignId, string $subscriberId): bool
    {
        return (int) $this->em->createQuery('SELECT COUNT(r.id) FROM ' . CampaignRecipient::class . ' r WHERE r.campaignId = :c AND r.subscriberId = :s')->setParameter('c', $campaignId)->setParameter('s', $subscriberId)->getSingleScalarResult() > 0;
    }

    public function byRef(string $ref): ?CampaignRecipient
    {
        return $this->em->getRepository(CampaignRecipient::class)->findOneBy(['ref' => $ref]);
    }

    public function countOf(string $campaignId): int
    {
        return (int) $this->em->createQuery('SELECT COUNT(r.id) FROM ' . CampaignRecipient::class . ' r WHERE r.campaignId = :c')->setParameter('c', $campaignId)->getSingleScalarResult();
    }

    public function page(string $campaignId, int $page, int $limit): array
    {
        /** @var list<array{name:?string,address:string}> $rows */
        $rows = $this->em->createQuery('SELECT s.name AS name, s.email AS address FROM ' . CampaignRecipient::class . ' r JOIN ' . Subscriber::class . ' s WITH s.id = r.subscriberId WHERE r.campaignId = :id ORDER BY r.id ASC')
            ->setParameter('id', $campaignId)->setFirstResult(($page - 1) * $limit)->setMaxResults($limit)->getArrayResult();

        return $rows;
    }

    public function refsOf(string $campaignId, ?string $search = null, array $internalAddresses = []): array
    {
        $query = $this->em->createQueryBuilder()->select('r.ref')->from(CampaignRecipient::class, 'r')
            ->where('r.campaignId = :id')->setParameter('id', $campaignId)
            ->orderBy('r.createdAt', 'ASC')->addOrderBy('r.id', 'ASC');

        if (null !== $search) {
            $query->join(Subscriber::class, 's', 'WITH', 's.id = r.subscriberId')
                ->andWhere("LOWER(s.email) LIKE :q ESCAPE '!'")
                ->setParameter('q', '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $search) . '%');

            if ([] !== $internalAddresses) {
                $query->andWhere('LOWER(s.email) NOT IN (:internal)')->setParameter('internal', $internalAddresses);
            }
        }

        /** @var list<array{ref:string}> $rows */
        $rows = $query->getQuery()->getArrayResult();

        return array_column($rows, 'ref');
    }

    public function identitiesOf(array $refs): array
    {
        if (\count($refs) > 50) {
            throw new \InvalidArgumentException('At most 50 identity references per page.');
        }

        /** @var list<array{ref:string,subscriberId:?string,address:?string,name:?string}> $rows */
        $rows = $this->em->createQuery('SELECT r.ref, s.id AS subscriberId, s.email AS address, s.name AS name FROM ' . CampaignRecipient::class . ' r LEFT JOIN ' . Subscriber::class . ' s WITH s.id = r.subscriberId WHERE r.ref IN (:refs)')
            ->setParameter('refs', $refs)->getArrayResult();
        $identities = [];

        foreach ($rows as $row) {
            $identities[$row['ref']] = ['subscriberId' => $row['subscriberId'], 'address' => $row['address'], 'name' => $row['name']];
        }

        return $identities;
    }

    public function selectedSince(\DateTimeImmutable $since): int
    {
        return (int) $this->em->createQuery('SELECT COUNT(r.id) FROM ' . CampaignRecipient::class . ' r WHERE r.createdAt > :since')->setParameter('since', $since)->getSingleScalarResult();
    }

    public function recharge(array $refs, \DateTimeImmutable $now): void
    {
        if ([] !== $refs) {
            $this->em->createQuery('UPDATE ' . CampaignRecipient::class . ' r SET r.createdAt = :now WHERE r.ref IN (:refs)')->setParameter('now', $now)->setParameter('refs', $refs)->execute();
        }
    }

    public function ofSubscriber(string $subscriberId): array
    {
        /** @var list<array{campaignId: string, ref: string, selectedAt: \DateTimeImmutable}> $rows */
        $rows = $this->em->createQuery('SELECT r.campaignId AS campaignId, r.ref AS ref, r.createdAt AS selectedAt FROM ' . CampaignRecipient::class . ' r WHERE r.subscriberId = :s ORDER BY r.createdAt ASC')->setParameter('s', $subscriberId)->getArrayResult();

        return $rows;
    }

    public function removeOfSubscriber(string $subscriberId): array
    {
        /** @var list<array{ref: string}> $rows */
        $rows = $this->em->createQuery('SELECT r.ref AS ref FROM ' . CampaignRecipient::class . ' r WHERE r.subscriberId = :s')->setParameter('s', $subscriberId)->getArrayResult();
        $this->em->createQuery('DELETE FROM ' . CampaignRecipient::class . ' r WHERE r.subscriberId = :s')->setParameter('s', $subscriberId)->execute();

        return array_column($rows, 'ref');
    }
}
