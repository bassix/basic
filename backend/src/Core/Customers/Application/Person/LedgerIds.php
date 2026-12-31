<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/**
 * For a provider of `CustomerRecords` whose records have ids of their own in the erasure ledger, because an older backup can
 * bring them back without the person (R-31-99). The permanent deletion of a customer or of one person of a company asks for
 * each person who goes, before it deletes anything, and writes these ids behind theirs. The replay after a restore never asks:
 * it reads the ledger and writes no entry.
 */
interface LedgerIds
{
    /** @return list<string> */
    public function ledgerIds(PersonId $person): array;
}
