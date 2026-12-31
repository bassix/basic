<?php

declare(strict_types=1);

namespace App\Core\Insights\Infrastructure\Scheduler;

use App\Core\Insights\Application\CompactUsage;
use Psr\Log\LoggerInterface;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/** Daily task of the default schedule: applies retention (R-34-09). Logs the count, nothing else. */
#[AsPeriodicTask(frequency: '1 day', schedule: 'default')]
final readonly class PurgeUsageTask
{
    public function __construct(private CompactUsage $compact, private LoggerInterface $logger)
    {
    }

    public function __invoke(): void
    {
        $this->logger->info('Usage statistics compacted.', ($this->compact)(fold: false));
    }
}
