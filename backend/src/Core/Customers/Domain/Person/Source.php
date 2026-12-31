<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain\Person;

/** Who entered a piece of customer data; staff-entered data stays hidden from an account holder until staff share it (plan 31, section 10). */
enum Source: string
{
    case Customer = 'customer';
    case Staff = 'staff';
}
