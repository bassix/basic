<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailContentErasure;
use App\Core\Shared\Application\Recovery\DrainErasures;

/** Deletes private MIME after its references commit, then acknowledges the durable job. */
final readonly class DrainMailContentErasures implements DrainErasures
{
    public const int BATCH = 100;

    public function __construct(private MailContentErasures $jobs, private MailSnapshotStore $snapshots)
    {
    }

    /** @param list<string> $ids */
    public function drainIds(array $ids): int
    {
        $done = 0;
        $firstFailure = null;

        foreach (array_unique($ids) as $id) {
            try {
                $job = $this->jobs->get($id);

                if (!$job instanceof MailContentErasure) {
                    continue;
                }
                $this->snapshots->deletePath($job->relativePath);
                $this->jobs->acknowledge($job->id);
                ++$done;
            } catch (\Throwable $failure) {
                $firstFailure ??= $failure;
            }
        }

        if ($firstFailure instanceof \Throwable) {
            throw new \RuntimeException('Mail content erasure is incomplete; pending jobs remain for retry.', previous: $firstFailure);
        }

        return $done;
    }

    public function drainPending(int $limit = self::BATCH): int
    {
        if ($limit < 1 || $limit > 1000) {
            throw new \InvalidArgumentException('Mail erasure batch size must be between 1 and 1000.');
        }

        return $this->drainIds(array_map(static fn (MailContentErasure $job): string => $job->id, $this->jobs->pending($limit)));
    }

    /** Restore preflight drains every committed job before application workers resume. */
    public function drainAll(): int
    {
        $done = 0;

        while (true) {
            $batch = $this->jobs->pending(self::BATCH);

            if ([] === $batch) {
                return $done;
            }
            $done += $this->drainIds(array_map(static fn (MailContentErasure $job): string => $job->id, $batch));
        }
    }
}
