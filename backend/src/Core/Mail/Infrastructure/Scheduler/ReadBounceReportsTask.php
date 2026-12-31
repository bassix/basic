<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Scheduler;

use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Mail\Application\ProcessBounceReports;
use Psr\Log\LoggerInterface;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/** Reads the bounce mailbox once a minute (R-33-30); a failure is logged without detail and never stops the schedule. */
#[AsPeriodicTask(frequency: '1 minute', schedule: 'default')]
final readonly class ReadBounceReportsTask
{
    public function __construct(private ProcessBounceReports $bounces, private LoggerInterface $logger)
    {
    }

    public function __invoke(): void
    {
        try {
            $this->bounces->run();
        } catch (MailServerNotReached $notReached) {
            $this->logger->warning('Bounce mailbox read waits for the mail server.', ['code' => $notReached->reason]);
        } catch (\Throwable $error) {
            $this->logger->error('Bounce mailbox read failed.', ['exception_class' => $error::class]);
        }
    }
}
