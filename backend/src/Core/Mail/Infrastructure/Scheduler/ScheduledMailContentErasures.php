<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Scheduler;

use App\Core\Mail\Application\DrainMailContentErasures;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/** Recovers committed erasures whose immediate post-commit callback did not finish. */
#[AsPeriodicTask(frequency: '1 minute', schedule: 'default')]
final readonly class ScheduledMailContentErasures
{
    public function __construct(private DrainMailContentErasures $cleaner)
    {
    }

    public function __invoke(): int
    {
        return $this->cleaner->drainPending();
    }
}
