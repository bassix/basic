<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/**
 * A refused sign-in. The caller answers every reason identically (R-95-15); `reason` (a fixed word) and `userId` are
 * only for the security log, never for the response.
 */
final class SignInFailed extends \RuntimeException
{
    public function __construct(public readonly string $reason, public readonly ?string $userId = null)
    {
        parent::__construct($reason);
    }
}
