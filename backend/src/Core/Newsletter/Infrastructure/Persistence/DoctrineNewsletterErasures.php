<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\NewsletterErasures;
use App\Core\Newsletter\Domain\NewsletterErasure;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineNewsletterErasures implements NewsletterErasures
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function remember(string $addressHash, \DateTimeImmutable $at): void
    {
        if ($this->has($addressHash)) {
            return;
        }
        $this->em->persist(new NewsletterErasure($addressHash, $at));
        $this->em->flush();
    }

    public function has(string $addressHash): bool
    {
        return $this->em->find(NewsletterErasure::class, $addressHash) instanceof NewsletterErasure;
    }

    public function forget(string $addressHash): void
    {
        $erasure = $this->em->find(NewsletterErasure::class, $addressHash);

        if ($erasure instanceof NewsletterErasure) {
            $this->em->remove($erasure);
            $this->em->flush();
        }
    }
}
