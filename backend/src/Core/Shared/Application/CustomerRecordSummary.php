<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** What one area holds under an address, as far as the page of a customer says it. */
final readonly class CustomerRecordSummary
{
    /**
     * @param positive-int $count at most CustomerRecordSource::COUNT_LIMIT
     * @param string       $view  the view of the area's list that holds records of the address
     */
    public function __construct(public int $count, public string $view = '')
    {
    }
}
