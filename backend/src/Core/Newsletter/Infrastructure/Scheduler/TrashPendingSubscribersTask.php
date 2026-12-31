<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Scheduler;

use App\Core\Newsletter\Application\EraseSubscriber;
use Psr\Log\LoggerInterface;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/** Moves expired unconfirmed sign-ups to trash (R-30-13), regardless of module state; failures are logged without detail. */
#[AsPeriodicTask(frequency: '1 day', schedule: 'default')]
final readonly class TrashPendingSubscribersTask
{
    public function __construct(private EraseSubscriber $erase, private LoggerInterface $logger)
    {
    }

    public function __invoke(): void
    {
        try {
            $this->logger->info('Unconfirmed newsletter sign-ups moved to trash.', ['count' => $this->erase->trashPending()]);
        } catch (\Throwable $error) {
            $this->logger->error('Moving unconfirmed newsletter sign-ups to trash failed.', ['exception_class' => $error::class]);
        }
    }
}
