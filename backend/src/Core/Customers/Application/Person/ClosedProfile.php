<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/** What closing did, so that the customer area knows what is left to do (plan 31, R-31-127). */
enum ClosedProfile
{
    /** A private customer: the address book is empty and the customer is in the trash. The account stays, as before. */
    case Customer;

    /** A person of a company: nothing but the revision has changed. The account goes, and the caller removes it. */
    case Person;
}
