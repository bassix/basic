<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Identity checks normalized mailboxes while holding the customer address lock. Contact details have no claim. */
interface CustomerIdentityClaims
{
    public function claimed(string $email): bool;
}
