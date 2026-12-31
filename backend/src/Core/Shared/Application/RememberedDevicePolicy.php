<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Operator policy consumed by the shared sign-in boundary. */
interface RememberedDevicePolicy
{
    public function days(): int;
}
