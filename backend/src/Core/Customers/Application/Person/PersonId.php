<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/** The id of a person: who signs in, comments, gets mail and can be erased. Never the id of a customer (plan 31, R-31-118, R-31-124). */
final readonly class PersonId
{
    public function __construct(public string $value)
    {
    }
}
