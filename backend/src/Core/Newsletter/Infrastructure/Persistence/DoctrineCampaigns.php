<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\Campaigns;
use App\Core\Newsletter\Application\CampaignTarget;
use App\Core\Newsletter\Application\CampaignVersionConflict;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignStatus;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\OptimisticLockException;

final readonly class DoctrineCampaigns implements Campaigns
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function byId(string $id, bool $fresh = false): ?Campaign
    {
        if ($fresh) {
            $cached = $this->em->getUnitOfWork()->tryGetById($id, Campaign::class);

            if ($cached instanceof Campaign) {
                $this->em->detach($cached);
            }
        }

        return $this->em->find(Campaign::class, $id);
    }

    public function statusOf(string $id): ?CampaignStatus
    {
        /** @var list<array{status: CampaignStatus|string}> $rows */
        $rows = $this->em->createQuery('SELECT c.status AS status FROM ' . Campaign::class . ' c WHERE c.id = :id')->setParameter('id', $id)->getArrayResult();

        return [] === $rows ? null : ($rows[0]['status'] instanceof CampaignStatus ? $rows[0]['status'] : CampaignStatus::tryFrom($rows[0]['status']));
    }

    public function deliveryState(string $id): ?array
    {
        /** @var list<array{status: CampaignStatus|string, target: array{lists: list<string>, segment: array{id: string, name: string, criteria: array<string, string>}|null}|null}> $rows */
        $rows = $this->em->createQuery('SELECT c.status AS status, c.target AS target FROM ' . Campaign::class . ' c WHERE c.id = :id')
            ->setParameter('id', $id)->getArrayResult();

        if ([] === $rows) {
            return null;
        }
        $status = $rows[0]['status'];

        return ['status' => $status instanceof CampaignStatus ? $status : CampaignStatus::from($status), 'target' => CampaignTarget::fromStored($rows[0]['target'])];
    }

    public function save(Campaign $campaign): void
    {
        try {
            $this->em->persist($campaign);
            $this->em->flush();
        } catch (OptimisticLockException $conflict) {
            throw new CampaignVersionConflict('The campaign changed meanwhile.', 0, $conflict);
        }
    }

    public function page(int $page, int $limit): array
    {
        /** @var list<Campaign> $rows */
        $rows = $this->em->createQuery('SELECT c FROM ' . Campaign::class . ' c ORDER BY c.createdAt DESC, c.id DESC')->setFirstResult(($page - 1) * $limit)->setMaxResults($limit)->getResult();

        return $rows;
    }

    public function count(): int
    {
        return (int) $this->em->createQuery('SELECT COUNT(c.id) FROM ' . Campaign::class . ' c')->getSingleScalarResult();
    }

    public function active(): array
    {
        /** @var list<Campaign> $rows */
        $rows = $this->em->createQuery('SELECT c FROM ' . Campaign::class . ' c WHERE c.status IN (:status) ORDER BY c.createdAt ASC, c.id ASC')
            ->setParameter('status', [CampaignStatus::Scheduled, CampaignStatus::Sending])->getResult();

        return $rows;
    }

    public function unfinished(): array
    {
        /** @var list<Campaign> $rows */
        $rows = $this->em->createQuery('SELECT c FROM ' . Campaign::class . ' c WHERE c.status IN (:status) ORDER BY c.createdAt ASC, c.id ASC')
            ->setParameter('status', [CampaignStatus::Draft, CampaignStatus::Scheduled, CampaignStatus::Sending, CampaignStatus::Paused])->getResult();

        return $rows;
    }

    public function targetsList(string $id): bool
    {
        // Read the committed target, not a campaign already held in the identity map before the list lock was acquired.
        /** @var list<array{target: array{lists: list<string>, segment: array{criteria: array<string, string>}|null}|null}> $rows */
        $rows = $this->em->createQuery('SELECT c.target AS target FROM ' . Campaign::class . ' c WHERE c.status IN (:status)')
            ->setParameter('status', [CampaignStatus::Draft, CampaignStatus::Scheduled, CampaignStatus::Sending, CampaignStatus::Paused])->getArrayResult();

        foreach ($rows as $row) {
            if (\in_array($id, $row['target']['lists'] ?? [], true) || $id === ($row['target']['segment']['criteria']['list'] ?? null)) {
                return true;
            }
        }

        return false;
    }
}
