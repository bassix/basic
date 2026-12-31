<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use Symfony\Component\Security\Core\Exception\AuthenticationException;

/** Every refused sign-in on its way to the one uniform answer; `reason` and `userId` reach only the security log. */
final class SignInRefused extends AuthenticationException
{
    public function __construct(public readonly string $reason, public readonly ?string $userId = null)
    {
        parent::__construct($reason);
    }
}
