<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Security;

use Symfony\Component\Security\Core\Exception\AuthenticationException;

/** Every refused customer sign-in on its way to the one uniform answer; `reason` and `accountId` reach only the security log. */
final class CustomerSignInRefused extends AuthenticationException
{
    public function __construct(public readonly string $reason, public readonly ?string $accountId = null)
    {
        parent::__construct($reason);
    }
}
