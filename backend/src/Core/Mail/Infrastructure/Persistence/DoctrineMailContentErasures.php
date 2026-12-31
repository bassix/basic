<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\MailContentErasures;
use App\Core\Mail\Domain\MailContentErasure;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\Clock;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineMailContentErasures implements MailContentErasures
{
    public function __construct(private EntityManagerInterface $em, private Clock $clock)
    {
    }

    public function enqueue(MailIntent $intent): void
    {
        if ($this->get($intent->id) instanceof MailContentErasure) {
            return;
        }
        $this->em->persist(MailContentErasure::forIntent($intent, $this->clock->now()));
        $this->em->flush();
    }

    public function get(string $id): ?MailContentErasure
    {
        return $this->em->find(MailContentErasure::class, $id);
    }

    public function pending(int $limit): array
    {
        /** @var list<MailContentErasure> $jobs */
        $jobs = $this->em->createQuery('SELECT e FROM ' . MailContentErasure::class . ' e ORDER BY e.queuedAt ASC, e.id ASC')
            ->setMaxResults($limit)->getResult();

        return $jobs;
    }

    public function acknowledge(string $id): void
    {
        $this->em->createQuery('DELETE FROM ' . MailContentErasure::class . ' e WHERE e.id = :id')
            ->setParameter('id', $id)->execute();
        $stale = $this->em->getUnitOfWork()->tryGetById($id, MailContentErasure::class);

        if ($stale instanceof MailContentErasure) {
            $this->em->detach($stale);
        }
    }
}
