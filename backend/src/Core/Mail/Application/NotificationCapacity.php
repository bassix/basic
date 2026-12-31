<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** Check optional notification capacity under MailAdmission; the worker still charges its send budget atomically. */
interface NotificationCapacity
{
    public function allows(int $newIntents): bool;
}
