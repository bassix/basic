<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain\Person;

/** Whether the one who buys is a private customer or a company (plan 31, R-31-110). */
enum CustomerKind: string
{
    case Person = 'person';

    case Company = 'company';
}
