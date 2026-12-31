<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/** One window of the customer list; the counts hold within the current search and language. */
final readonly class PersonPage
{
    /**
     * @param list<PersonRecord|LegacyCustomer>                     $items
     * @param array{all: int, guest: int, account: int, trash: int} $counts
     */
    public function __construct(public array $items, public int $total, public int $page, public int $pages, public int $size, public array $counts)
    {
    }
}
