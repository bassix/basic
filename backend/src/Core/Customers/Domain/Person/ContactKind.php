<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain\Person;

/** What a contact detail is (plan 31, R-31-119). */
enum ContactKind: string
{
    case Email = 'email';

    case Phone = 'phone';

    case Mobile = 'mobile';

    case Fax = 'fax';
}
