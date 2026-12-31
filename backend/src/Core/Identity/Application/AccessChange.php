<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/**
 * What a change of the own password, address or profiles left: the account at the security version this change wrote,
 * and whether the device of the session that asked still existed then and now stands for that version. Only then
 * does the session go on (R-32-30).
 */
final readonly class AccessChange
{
    public function __construct(public Account $account, public bool $deviceKept)
    {
    }
}
