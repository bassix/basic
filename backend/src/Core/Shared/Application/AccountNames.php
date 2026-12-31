<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** A display name only; an address is never a substitute for a public attribution. */
interface AccountNames
{
    public function name(string $id): ?string;
}
