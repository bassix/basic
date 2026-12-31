<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Scheduler;

use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Scheduler\Attribute\AsSchedule;
use Symfony\Component\Scheduler\Schedule;
use Symfony\Component\Scheduler\ScheduleProviderInterface;
use Symfony\Contracts\Cache\CacheInterface;

/**
 * The default schedule, consumed by the worker as transport `scheduler_default`. It is stateful (checkpoints in the
 * cache pool below var/share, the volume `share`, so a restarted worker catches up on the last missed run) and locked
 * (the lock store of LOCK_DSN), so two workers never run the same task twice. Recurring tasks are attached by the
 * contexts that own them (including automatic trash moves, mail processing and scheduled publication).
 */
#[AsSchedule]
final readonly class ScheduleProvider implements ScheduleProviderInterface
{
    public function __construct(
        #[Autowire(service: 'app.cache.scheduler')]
        private CacheInterface $cache,
        private LockFactory $lockFactory,
    ) {
    }

    public function getSchedule(): Schedule
    {
        return new Schedule()
            ->stateful($this->cache)
            ->lock($this->lockFactory->createLock('scheduler-default', autoRelease: false))
            ->processOnlyLastMissedRun(true);
    }
}
