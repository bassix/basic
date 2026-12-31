<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** The read-only view of the suppression list for other contexts (R-33-31): whether an address is blocked right now. */
interface MailSuppressionLookup
{
    public function isSuppressed(string $address): bool;
}
