<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

/**
 * What a new password or a confirmed new address left behind (plan 31, R-31-39): the account at the security version
 * this very write produced, and whether the device of the caller's session went along to it. A session is kept only
 * for exactly this version and only with that device. A later change of the account, or a sign-out that removed the
 * device while the change was on its way, therefore ends the session whatever the caller does next.
 */
final readonly class AccountChange
{
    public function __construct(public CustomerAccount $account, public bool $deviceKept)
    {
    }
}
