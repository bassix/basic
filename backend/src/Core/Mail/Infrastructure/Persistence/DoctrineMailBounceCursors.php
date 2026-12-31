<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\MailBounceCursors;
use App\Core\Mail\Domain\MailBounceCursor;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineMailBounceCursors implements MailBounceCursors
{
    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function get(string $sourceKey): ?MailBounceCursor
    {
        return $this->em->find(MailBounceCursor::class, $sourceKey);
    }

    public function save(MailBounceCursor $cursor): void
    {
        $this->em->persist($cursor);
        $this->em->flush();
    }
}
