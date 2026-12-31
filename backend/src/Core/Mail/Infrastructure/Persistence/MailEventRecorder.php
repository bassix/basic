<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Domain\MailEvent;
use App\Core\Shared\Application\Clock;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

final readonly class MailEventRecorder
{
    public function __construct(private EntityManagerInterface $em, private Clock $clock)
    {
    }

    public function record(string $intentId, string $dimension, string $state, ?string $reason = null): void
    {
        $this->em->persist(new MailEvent(Uuid::v7()->toRfc4122(), $intentId, $dimension, $state, $this->clock->now(), $reason));
        $this->em->flush();
    }
}
