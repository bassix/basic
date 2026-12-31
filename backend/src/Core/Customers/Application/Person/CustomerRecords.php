<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/**
 * What another context keeps about a person of a customer (plan 31, R-31-130), published for every module and build-out that
 * stores records which go with a person. A class that implements it is found by itself (tag `app.customer_records`). A context
 * whose records stand for themselves, such as subscribers or enquiries, does not join, also when they have the address of
 * a person: they have their own export and erasure (R-31-79). The key is the person and never the customer, because the
 * right to a copy and to be forgotten is one human's: a colleague's records stay (R-31-124).
 */
interface CustomerRecords
{
    /**
     * The sections of the data export by name. With the viewer `self` nothing may appear that the person does not see
     * in their account, neither as a field nor as an id or a count (R-31-70, R-31-72).
     *
     * With `$since` only records created after this moment count (`>`, the times have whole seconds), whoever the viewer is. A
     * later change of an older one does not count, and one without a moment of creation stays out:
     * staff gave the person another address then, so what is older belongs to somebody who may be a stranger to the reader
     * (R-31-132). Null is since ever. The export of a company by staff asks for everything;
     * the file of a private customer asks with the moment and, to say how much stayed out, once without it. The file of one
     * contact person of a company does not ask this at all: see `PersonFacts`.
     *
     * @return array<string, mixed>
     */
    public function export(PersonId $person, Viewer $viewer, ?\DateTimeImmutable $since): array;

    /**
     * The permanent deletion: in the administration, with the module data and in the replay after a restore. It runs in
     * the caller's transaction, under the locks of the address and of the customer, once for each person who goes, and before
     * the row of the person goes. In the replay each provider has a transaction of its own, the person may be gone already,
     * and the call comes again after a failure: the row of the person stays until every provider is done, so what is found
     * through it is still found. Nothing is written into the erasure ledger here; `LedgerIds` is for that.
     *
     * To return means that every record of this person is gone. Whatever keeps one of them is thrown: a caught error counts
     * as done, and nobody asks again.
     *
     * Work through Doctrine: do not keep the connection of the driver, and do not end the shared connection or change its
     * settings, not with SQL either. They belong into a DBAL middleware, because the connection can be replaced after a
     * failure. For the same reason keep no entity and no prepared statement between two calls.
     */
    public function erase(PersonId $person): void;
}
