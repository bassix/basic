<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Scheduler;

use App\Core\Newsletter\Application\SendWaitingConfirmations;
use Psr\Log\LoggerInterface;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/** Queues the confirmation mails of imported subscribers that waited for room in the mail queue; a failure is logged without detail. */
#[AsPeriodicTask(frequency: '1 minute', schedule: 'default')]
final readonly class SendWaitingConfirmationsTask
{
    public function __construct(private SendWaitingConfirmations $send, private LoggerInterface $logger)
    {
    }

    public function __invoke(): void
    {
        try {
            $count = ($this->send)();

            if ($count > 0) {
                $this->logger->info('Waiting newsletter confirmations queued.', ['count' => $count]);
            }
        } catch (\Throwable $error) {
            $this->logger->error('Queueing waiting newsletter confirmations failed.', ['exception_class' => $error::class]);
        }
    }
}
