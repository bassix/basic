<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** The jobs that run by time, and when each of them last did (#3055). */
interface ScheduledJobs
{
    /** `every` in seconds; `since`: from when on this job was due to come, null while the service never ran.
     * @return list<array{name: string, every: int, since: ?\DateTimeImmutable, lastRun: ?\DateTimeImmutable, failed: bool}> */
    public function all(): array;
}
