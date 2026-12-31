<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\Customer;

/** What a file by staff holds, as the question before it describes it (#3050). */
enum ExportScope: string
{
    /** The company with everybody in it. */
    case Company = 'company';

    /** A private customer, who is its only person. */
    case Person = 'person';

    /** One person of a company, without the others and without what staff typed. */
    case ContactPerson = 'contact_person';

    /** @param self $ofCompany what was asked for, if the customer is a company; of a private customer there is one file */
    public static function of(Customer $customer, self $ofCompany): self
    {
        return $customer->isCompany() ? $ofCompany : self::Person;
    }
}
