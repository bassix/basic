<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Scheduler;

use App\Core\Contact\Application\ContactAttachments;
use App\Core\Contact\Application\ReceiveContactAttachment;
use App\Core\Shared\Application\Clock;
use Psr\Log\LoggerInterface;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/** Hourly task of the default schedule: removes uploads that no contact request claimed in time, and files without a row (#1027). */
#[AsPeriodicTask(frequency: '1 hour', schedule: 'default')]
final readonly class PurgeContactAttachments
{
    public function __construct(private ContactAttachments $attachments, private Clock $clock, private LoggerInterface $logger)
    {
    }

    public function __invoke(): int
    {
        $removed = $this->attachments->purge($this->clock->now()->modify(\sprintf('-%d seconds', ReceiveContactAttachment::PENDING_SECONDS)));
        $this->logger->info('Expired contact uploads purged.', ['count' => $removed]);

        return $removed;
    }
}
