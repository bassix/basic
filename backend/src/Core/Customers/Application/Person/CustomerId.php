<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/** The id of a customer: the one who buys. It is never the id of one of its persons (plan 31, R-31-118, R-31-124). */
final readonly class CustomerId
{
    public function __construct(public string $value)
    {
    }
}
