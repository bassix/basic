<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** A customer, optionally restricted to the address of one person or contact detail. */
final readonly class CustomerFilter
{
    public function __construct(public string $customer, public ?string $member)
    {
    }

    /** @return array<string, string> */
    public function parameters(): array
    {
        return array_filter(['customer' => $this->customer, 'member' => $this->member], is_string(...));
    }
}
