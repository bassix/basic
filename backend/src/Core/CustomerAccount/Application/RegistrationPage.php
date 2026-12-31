<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

/** One window of the registration list; the counts hold within the current search. */
final readonly class RegistrationPage
{
    /**
     * @param list<Registration>                                      $items
     * @param array{all: int, pending: int, expired: int, trash: int} $counts
     */
    public function __construct(public array $items, public int $total, public int $page, public int $pages, public int $size, public array $counts)
    {
    }
}
