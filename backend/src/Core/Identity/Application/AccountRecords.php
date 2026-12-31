<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

interface AccountRecords
{
    /** @return array<string, mixed> Account data keyed by provider, including build-out providers. */
    public function export(string $user): array;

    /**
     * Also called by the replay of the erasure ledger after a restore, for every id in it: the account may be gone already
     * or never have had such records, and the call may come again.
     *
     * To return means that every record of this account is gone. Whatever keeps one of them is thrown: a caught error counts
     * as done, and nobody asks again.
     *
     * Work through Doctrine: do not keep the connection of the driver, and do not end the shared connection or change its
     * settings, not with SQL either. They belong into a DBAL middleware, because the connection can be replaced after a
     * failure. For the same reason keep no entity and no prepared statement between two calls.
     */
    public function erase(string $user): void;
}
