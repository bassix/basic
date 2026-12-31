<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** Durable outside the database: a restore must replay the live ledger before traffic and workers resume. */
interface AccountErasureLedger
{
    /**
     * @param ?int $wait  seconds to wait for the lease of the mail volume, which a backup or a delivery holds; null for
     *                    the half minute that suits work of staff
     * @param bool $staff the account was no customer: the customer whom a move once made of the same account stays
     */
    public function record(string $id, \DateTimeImmutable $at, ?int $wait = null, bool $staff = false): void;

    /** @return list<string> */
    public function idsFrom(string $path): array;

    /** @return list<string> those of them that were erased as staff only */
    public function staffIdsFrom(string $path): array;
}
