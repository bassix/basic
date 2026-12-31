<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\ConsentRecords;
use App\Core\Newsletter\Domain\ConsentRecord;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineConsentRecords implements ConsentRecords
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function add(ConsentRecord $record): void
    {
        $this->em->persist($record);
        $this->em->flush();
    }

    public function stage(ConsentRecord $record): void
    {
        $this->em->persist($record);
    }

    public function of(string $subscriberId): array
    {
        /** @var list<ConsentRecord> $rows */
        $rows = $this->em->createQuery('SELECT c FROM ' . ConsentRecord::class . ' c WHERE c.subscriberId = :id ORDER BY c.occurredAt ASC, c.id ASC')->setParameter('id', $subscriberId)->getResult();

        return $rows;
    }

    public function deleteOf(string $subscriberId): void
    {
        $this->em->createQuery('DELETE FROM ' . ConsentRecord::class . ' c WHERE c.subscriberId = :id')->setParameter('id', $subscriberId)->execute();
    }
}
