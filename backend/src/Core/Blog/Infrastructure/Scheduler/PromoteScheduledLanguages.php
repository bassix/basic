<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Scheduler;

use App\Core\Blog\Application\ChangeLanguageState;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Shared\Application\Clock;
use Psr\Log\LoggerInterface;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/**
 * Every minute on the default schedule: publishes the scheduled languages whose time has come with their current draft
 * (R-32-32) and removes the snapshots of languages that stayed `not_planned` or `absent` for 30 days (R-32-33). Both are
 * idempotent; a second worker or a second run finds nothing to do.
 */
#[AsPeriodicTask(frequency: '1 minute', schedule: 'default')]
final readonly class PromoteScheduledLanguages
{
    public const int DISCARD_DAYS = 30;

    public function __construct(private ChangeLanguageState $states, private LanguageStateStore $store, private Clock $clock, private LoggerInterface $logger)
    {
    }

    public function __invoke(): int
    {
        $promoted = $this->states->promoteDue();
        $purged = $this->store->purgeDiscarded($this->clock->now()->modify(\sprintf('-%d days', self::DISCARD_DAYS)));

        if ($promoted > 0 || $purged > 0) {
            $this->logger->info('Scheduled languages promoted.', ['promoted' => $promoted, 'purgedSnapshots' => $purged]);
        }

        return $promoted;
    }
}
