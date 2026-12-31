<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Scheduler;

use App\Core\Contact\Application\ImportContactReplies;
use App\Core\Contact\Application\IncomingReplies;
use Psr\Log\LoggerInterface;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

#[AsPeriodicTask(frequency: '1 minute', schedule: 'default')]
final readonly class ImportContactRepliesTask
{
    public function __construct(private ImportContactReplies $importer, private IncomingReplies $mailbox, private LoggerInterface $logger)
    {
    }

    public function __invoke(): void
    {
        try {
            $this->importer->run();
        } catch (\Throwable $error) {
            if ($this->mailbox->isSilence($error)) {
                // The import goes on where it stopped, and the inbox names the reason until then.
                $this->logger->warning('Contact inbox import waits for the mail server, which does not answer.');

                return;
            }
            $this->logger->error('Contact inbox import failed.', ['exception_class' => $error::class]);
        }
    }
}
