<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Identity\Application\AccountErasureLedger;

/** Observes the erasure boundary without writing a production journal from rollback-based tests. */
final class AccountErasureRecorder implements AccountErasureLedger
{
    /** @var list<string> */
    public array $ids = [];

    /** @var list<string> */
    public array $recorded = [];

    /** @var list<string> those of the recorded ones that were staff only */
    public array $staff = [];

    public bool $fail = false;

    /** A real journal the entries go to first, with the wait of the caller. */
    public ?AccountErasureLedger $journal = null;

    public function record(string $id, \DateTimeImmutable $at, ?int $wait = null, bool $staff = false): void
    {
        if ($this->fail) {
            throw new \RuntimeException('The ledger is unavailable.');
        }
        $this->journal?->record($id, $at, $wait, $staff);
        $this->recorded[] = $id;

        if ($staff) {
            $this->staff[] = $id;
        }
    }

    public function idsFrom(string $path): array
    {
        return $this->ids;
    }

    public function staffIdsFrom(string $path): array
    {
        return $this->staff;
    }
}
