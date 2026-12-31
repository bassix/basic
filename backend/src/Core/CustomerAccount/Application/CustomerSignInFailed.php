<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

/**
 * A refused customer sign-in. The caller answers every reason identically (R-31-56); `reason` (a fixed word) and
 * `accountId` are only for the security log, never for the response.
 */
final class CustomerSignInFailed extends \RuntimeException
{
    public function __construct(public readonly string $reason, public readonly ?string $accountId = null)
    {
        parent::__construct($reason);
    }
}
