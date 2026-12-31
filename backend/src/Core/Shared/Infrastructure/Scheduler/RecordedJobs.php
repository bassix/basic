<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Scheduler;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ScheduledJobs;
use Psr\Cache\CacheItemPoolInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\Messenger\Event\WorkerStartedEvent;
use Symfony\Component\Scheduler\Event\FailureEvent;
use Symfony\Component\Scheduler\Event\PostRunEvent;
use Symfony\Component\Scheduler\Generator\MessageContext;
use Symfony\Component\Scheduler\Messenger\ServiceCallMessage;
use Symfony\Component\Scheduler\ScheduleProviderInterface;

/**
 * Writes down every run of a job of the default schedule (#3055), beside the checkpoints of the schedule itself: the pool is the
 * one place the worker and the website share without the database. Nothing here may stop a job, so a pool that cannot be
 * written costs the status and no more.
 */
final readonly class RecordedJobs implements ScheduledJobs
{
    public function __construct(
        #[Autowire(service: 'scheduler.provider.default')]
        private ScheduleProviderInterface $schedule,
        #[Autowire(service: 'app.cache.scheduler')]
        private CacheItemPoolInterface $pool,
        private Clock $clock,
        private LoggerInterface $logger,
    ) {
    }

    /** From here on every job is due. One that then never comes can be told from one that has not had its time yet. */
    #[AsEventListener]
    public function started(WorkerStartedEvent $event): void
    {
        if (!\in_array('scheduler_default', $event->getWorker()->getMetadata()->getTransportNames(), true)) {
            return;
        }

        $this->quietly(function (): void {
            foreach ($this->messages() as [$job]) {
                $item = $this->pool->getItem($this->key($job));

                if (!$item->isHit()) {
                    $this->pool->save($item->set(['since' => $this->clock->now()->getTimestamp()]));
                }
            }
        });
    }

    #[AsEventListener]
    public function ran(PostRunEvent $event): void
    {
        $this->record($event->getMessage(), false);
    }

    #[AsEventListener]
    public function failed(FailureEvent $event): void
    {
        $this->record($event->getMessage(), true);
    }

    public function all(): array
    {
        return array_map(fn (array $message): array => ['name' => $this->name($message[0]), 'every' => $message[1]] + $this->known($message[0]), iterator_to_array($this->messages(), false));
    }

    /** @return \Generator<array{object, int}> the jobs and the seconds from one run to the next */
    private function messages(): \Generator
    {
        $now = $this->clock->now();

        foreach ($this->schedule->getSchedule()->getRecurringMessages() as $message) {
            $trigger = $message->getTrigger();
            $next = $trigger->getNextRunDate($now);
            $after = null === $next ? null : $trigger->getNextRunDate($next);

            // A job that comes once has no rhythm to compare with the clock.
            if (null === $next || null === $after) {
                continue;
            }

            foreach ($message->getMessages(new MessageContext('default', $message->getId(), $trigger, $now)) as $job) {
                yield [$job, $after->getTimestamp() - $next->getTimestamp()];
            }
        }
    }

    private function record(object $job, bool $failed): void
    {
        $this->quietly(function () use ($job, $failed): void {
            $item = $this->pool->getItem($this->key($job));
            $now = $this->clock->now()->getTimestamp();
            $before = $item->get();
            $this->pool->save($item->set(['since' => \is_array($before) ? $before['since'] ?? $now : $now, 'at' => $now, 'failed' => $failed]));
        });
    }

    private function quietly(\Closure $write): void
    {
        try {
            $write();
        } catch (\Throwable $exception) {
            $this->logger->warning('The run of a scheduled job was not recorded.', ['exception_class' => $exception::class]);
        }
    }

    /** @return array{since: ?\DateTimeImmutable, lastRun: ?\DateTimeImmutable, failed: bool} */
    private function known(object $job): array
    {
        $kept = $this->pool->getItem($this->key($job))->get();
        $time = static fn (string $name): ?\DateTimeImmutable => \is_array($kept) && \is_int($kept[$name] ?? null) ? new \DateTimeImmutable('@' . $kept[$name]) : null;

        return ['since' => $time('since'), 'lastRun' => $time('at'), 'failed' => \is_array($kept) && true === ($kept['failed'] ?? null)];
    }

    private function key(object $job): string
    {
        return 'last_run.' . hash('xxh128', $job instanceof \Stringable ? (string) $job : $job::class);
    }

    /** The class without its namespace: what whoever looks after the server finds in the log. */
    private function name(object $job): string
    {
        $class = $job instanceof ServiceCallMessage ? $job->getServiceId() : $job::class;

        return substr($class, (int) strrpos('\\' . $class, '\\'));
    }
}
