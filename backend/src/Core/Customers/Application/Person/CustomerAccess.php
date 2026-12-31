<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/**
 * What another context opened for the persons of a customer to sign in with: remembered devices and links (plan 31,
 * R-31-103). Customers calls it when staff move the customer to the trash or correct the address of somebody who is only
 * invited; the customer area implements it. The security version of the accounts, which ends the sessions, rises with the
 * trash itself (`People::replace`). Everything here runs inside the caller's transaction and lock and ends for good: a
 * restore brings nothing back (R-31-58).
 */
interface CustomerAccess
{
    /** The trash: every account of the customer, one by one (R-31-126). */
    public function endForCustomer(CustomerId $id): void;

    /** One person: nothing of a colleague ends. */
    public function endForPerson(PersonId $id): void;
}
