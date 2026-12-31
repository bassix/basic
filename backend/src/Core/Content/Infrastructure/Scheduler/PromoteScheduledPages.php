<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Scheduler;

use App\Core\Content\Application\PagePublication;
use App\Core\Content\Infrastructure\Persistence\SnapshotRetention;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

#[AsPeriodicTask(frequency: '1 minute', schedule: 'default')]
final readonly class PromoteScheduledPages
{
    public function __construct(private PagePublication $publication, private SnapshotRetention $retention)
    {
    }
    public function __invoke(): int
    {
        $count = $this->publication->promoteDue();
        $this->retention->purgeDiscarded();

        return $count;
    }
}
