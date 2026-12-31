<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\ConsentRecord;

/**
 * The erasures of subscribers, kept outside the database backup (R-30-24, GDPR Art. 17): after an older backup is
 * restored, `ReplayNewsletterErasures` applies the ledger so that an erased person does not come back. It holds the
 * subscriber id and the time, plus proof of withdrawals, never the address.
 */
interface NewsletterErasureLedger
{
    /** Appends the id before the deletion, so a failure here stops the erasure instead of leaving it untraceable. */
    public function record(string $subscriberId, \DateTimeImmutable $at): void;

    public function withdraw(ConsentRecord $record): void;

    /** @return iterable<ConsentRecord> in append order */
    public function withdrawalsFrom(string $path): iterable;

    /** Compare validated copies including order and proof, without loading both into memory. */
    public function matchesLive(string $path): bool;

    /** Path of the live journal, to be backed up together with the database. */
    public function livePath(): string;

    public function withdrawalPath(): string;

    /**
     * @return list<string> the distinct subscriber ids of a ledger file
     *
     * @throws \RuntimeException for a file that is not a private regular ledger of valid lines
     */
    public function idsFrom(string $path): array;
}
