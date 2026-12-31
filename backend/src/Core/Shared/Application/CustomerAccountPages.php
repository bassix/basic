<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Switch on with the website pages that redeem customer area links (#2515). */
final readonly class CustomerAccountPages
{
    public function __construct(public bool $available = false)
    {
    }
}
