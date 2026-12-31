<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\AccessChange;
use Symfony\Component\HttpFoundation\Cookie;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Http\Authenticator\Token\PostAuthenticationToken;
use Symfony\Component\Security\Http\RememberMe\ResponseListener;

/**
 * What becomes of the session that changed its own password, address or profiles (R-32-30). It goes on only for the
 * security version this change wrote and only with the device it had: the session gets a new id and a token at that
 * version, and no device is started here. A session whose device was ended while the change was on its way, by a
 * sign-out or by "End all sessions", ends: the change counts, the browser is not signed in.
 */
final readonly class StaffSessionRenewal
{
    public function __construct(private TokenStorageInterface $tokens)
    {
    }

    public function __invoke(Request $request, AccessChange $change, string $firewall, bool $clearRememberCookie = false): void
    {
        if ($clearRememberCookie && $request->cookies->has(StaffRememberMe::COOKIE)) {
            // The account change already revoked remembered access. Never delete a device by an untrusted cookie series.
            $request->attributes->set(ResponseListener::COOKIE_ATTR_NAME, new Cookie(
                StaffRememberMe::COOKIE,
                null,
                1,
                '/',
                null,
                true,
                true,
                false,
                Cookie::SAMESITE_STRICT
            ));
        }

        if (!$change->deviceKept) {
            $request->getSession()->invalidate();
            $this->tokens->setToken(null);

            return;
        }
        $user = StaffUser::of($change->account);
        $request->getSession()->migrate(true);
        $this->tokens->setToken(new PostAuthenticationToken($user, $firewall, $user->getRoles()));
    }
}
