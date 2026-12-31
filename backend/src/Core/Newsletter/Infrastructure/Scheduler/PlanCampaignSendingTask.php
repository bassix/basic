<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Scheduler;

use App\Core\Newsletter\Application\PlanCampaignSending;
use Psr\Log\LoggerInterface;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/** Starts due campaigns and queues their next chunk at the configured rate (R-30-34); a failure is logged without detail and tried again next minute. */
#[AsPeriodicTask(frequency: '1 minute', schedule: 'default')]
final readonly class PlanCampaignSendingTask
{
    public function __construct(private PlanCampaignSending $plan, private LoggerInterface $logger)
    {
    }

    public function __invoke(): void
    {
        try {
            $count = ($this->plan)();

            if ($count > 0) {
                $this->logger->info('Newsletter campaign mails queued.', ['count' => $count]);
            }
        } catch (\Throwable $error) {
            $this->logger->error('Planning newsletter campaigns failed.', ['exception_class' => $error::class]);
        }
    }
}
