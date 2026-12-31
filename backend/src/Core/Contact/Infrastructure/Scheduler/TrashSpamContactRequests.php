<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Scheduler;

use App\Core\Contact\Application\ContactRequests;
use App\Core\Shared\Application\Clock;
use Psr\Log\LoggerInterface;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/** Daily task of the default schedule: moves to trash `spam` requests 30 days after receipt or the last staff restore and nothing else (R-31-05, R-95-17). */
#[AsPeriodicTask(frequency: '1 day', schedule: 'default')]
final readonly class TrashSpamContactRequests
{
    public const int RETENTION_DAYS = 30;

    public function __construct(private ContactRequests $requests, private Clock $clock, private LoggerInterface $logger)
    {
    }

    public function __invoke(): int
    {
        $moved = $this->requests->trashSpamBefore($this->clock->now()->modify(\sprintf('-%d days', self::RETENTION_DAYS)));
        $this->logger->info('Spam contact requests moved to trash.', ['count' => $moved]);

        return $moved;
    }
}
