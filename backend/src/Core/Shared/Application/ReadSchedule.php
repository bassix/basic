<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * Whether the jobs that run by time do run (#3055): publication by date, mails, clean-up. They have a service of their own, and
 * when it does not run nothing else says so. Every job answers for itself: one that never came must not hide behind another one
 * of the same rhythm.
 *
 * - `ok`: came at its time. - `waiting`: its first time has not come yet, as on a new installation. - `late`: came before and has
 * missed its time since. - `never`: its first time has passed and it did not come. - `failed`: came and ended with an error.
 *
 * @phpstan-type State 'ok'|'waiting'|'late'|'never'|'failed'
 * @phpstan-type Job array{name: string, every: int, lastRun: ?string, state: State}
 */
final readonly class ReadSchedule
{
    /** How long after its time a job counts as missed, in seconds: a restart of the service and a slow job take their time. */
    private const int GRACE = 240;

    public function __construct(private ScheduledJobs $jobs, private Clock $clock)
    {
    }

    /** @return array{running: bool, lastRun: ?string, jobs: list<Job>} */
    public function status(): array
    {
        $known = $this->jobs->all();
        // A job without a time of its own counts from the first sign of the service.
        $signs = array_filter(array_merge(array_column($known, 'since'), array_column($known, 'lastRun')));
        $first = [] === $signs ? null : min($signs);
        $runs = array_filter(array_column($known, 'lastRun'));
        $newest = [] === $runs ? null : max($runs);
        $jobs = array_map(fn (array $job): array => [
            'name'    => $job['name'],
            'every'   => $job['every'],
            'lastRun' => $job['lastRun']?->format(\DATE_ATOM),
            'state'   => $this->state($job, $first),
        ], $known);
        usort($jobs, static fn (array $a, array $b): int => [$a['every'], $a['name']] <=> [$b['every'], $b['name']]);

        return [
            // The shortest rhythm is the pulse of the service.
            'running' => $newest instanceof \DateTimeImmutable && !$this->missed($newest, $jobs[0]['every']),
            'lastRun' => $newest?->format(\DATE_ATOM),
            'jobs'    => $jobs,
        ];
    }

    /** @param array{every: int, since: ?\DateTimeImmutable, lastRun: ?\DateTimeImmutable, failed: bool} $job
     * @return State */
    private function state(array $job, ?\DateTimeImmutable $first): string
    {
        $due = $job['since'] ?? $first;

        return match (true) {
            !$job['lastRun'] instanceof \DateTimeImmutable => $due instanceof \DateTimeImmutable && $this->missed($due, $job['every']) ? 'never' : 'waiting',
            $this->missed($job['lastRun'], $job['every'])  => 'late',
            $job['failed']                                 => 'failed',
            default                                        => 'ok',
        };
    }

    private function missed(\DateTimeImmutable $last, int $every): bool
    {
        return $last < $this->clock->now()->modify('-' . (2 * $every + self::GRACE) . ' seconds');
    }
}
