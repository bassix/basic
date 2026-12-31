<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\Lock\LockInterface;

/** Keep changes to delivery eligibility serialized with the final check and transport handoff. */
interface NotificationDeliveryGuard extends NotificationGuard
{
    /** @return list<LockInterface> Unacquired locks in acquisition order, empty for unrelated mail. */
    public function deliveryLocks(string $occasion, string $recordId): array;
}
