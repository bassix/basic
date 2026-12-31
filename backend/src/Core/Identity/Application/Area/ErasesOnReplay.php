<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

/**
 * An area that keeps records of its own under ids of the one erasure ledger (plan 31, R-31-60, R-31-99). The replay
 * after a restore passes every id of the ledger to every implementation (tag `app.erases_on_replay`); an id that is not
 * one of its records is no work and no failure. Each call owns its locks and its transaction.
 */
interface ErasesOnReplay
{
    /**
     * Erases the record with this id and its mails, whatever its state; true when there was one. To return means that
     * everything of it is gone: whatever keeps a part is thrown. That stops neither the other areas nor the ids that
     * follow. The replay logs it, fails at the end, and calls again next time.
     */
    public function eraseReplayed(string $id): bool;
}
