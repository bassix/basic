<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Infrastructure\Scheduler;

use App\Core\CustomerAccount\Application\ManageRegistrations;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/**
 * Registrations nobody confirmed end 14 days after they began or were restored (plan 31, 8.1), also while the module
 * is off. Only staff delete them.
 */
#[AsPeriodicTask(frequency: '1 day', schedule: 'default')]
final readonly class ExpireRegistrationsTask
{
    public function __construct(private ManageRegistrations $registrations)
    {
    }

    public function __invoke(): void
    {
        $this->registrations->expireOverdue();
    }
}
