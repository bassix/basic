<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\Segments;
use App\Core\Newsletter\Domain\Segment;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineSegments implements Segments
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function all(): array
    {
        /** @var list<Segment> $rows */
        $rows = $this->em->createQuery('SELECT s FROM ' . Segment::class . ' s ORDER BY s.name ASC, s.id ASC')->getResult();

        return $rows;
    }

    public function byId(string $id): ?Segment
    {
        return $this->em->find(Segment::class, $id);
    }

    public function save(Segment $segment): void
    {
        $this->em->persist($segment);
        $this->em->flush();
    }

    public function remove(Segment $segment): void
    {
        $this->em->remove($segment);
        $this->em->flush();
    }
}
