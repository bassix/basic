<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Scheduler;

use App\Core\Comment\Application\TrashOldSpam;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/** Privacy housekeeping continues while the public module is off. */
#[AsPeriodicTask(frequency: '1 hour', schedule: 'default')]
final readonly class TrashSpamComments
{
    public function __construct(private TrashOldSpam $trash)
    {
    }

    public function __invoke(): int
    {
        return ($this->trash)();
    }
}
