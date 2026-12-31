<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactRequestStatus;

/** One page of the inbox (R-32-24): the requests, the total of the filter, the page, the number of pages (at least 1) and the count per status. */
final readonly class ContactRequestList
{
    /**
     * @param list<ContactRequestView>                          $items
     * @param array<value-of<ContactRequestStatus>|'open', int> $counts
     */
    public function __construct(public array $items, public int $total, public int $page, public int $pages, public array $counts)
    {
    }
}
