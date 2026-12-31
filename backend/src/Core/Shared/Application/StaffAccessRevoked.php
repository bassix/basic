<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Dispatched synchronously inside the account transaction, including erasure replay. */
final readonly class StaffAccessRevoked
{
    public function __construct(public string $userId, public bool $erased)
    {
    }
}
