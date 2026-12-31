<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Security\Core\Exception\AuthenticationException;

/**
 * The member of staff behind the request, as the account is now and not as it was when the request came in (#2511). For a
 * data export: it hands out everything about a person at once, so it asks again when it has the lock it waited for. Every
 * other read of staff checks the right at the start of the request.
 */
interface ActingStaff
{
    /**
     * @throws AuthenticationException when the account or the session has ended
     * @throws AccessDeniedException   when the account may not do this any more
     */
    public function assertStillMay(string $action): void;
}
