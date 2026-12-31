<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Erases privately owned notification data whose owner disappeared before delivery. */
interface NotificationErasureGuard
{
    /** True means the data was erased and the worker must stop without writing its cached intent back. */
    public function eraseIfOrphaned(string $recordId): bool;
}
