<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use App\Core\CustomerAccount\Application\AccountChange;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Security\Core\Authentication\Token\RememberMeToken;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Http\Authenticator\Token\PostAuthenticationToken;
use Symfony\Component\Security\Http\RememberMe\RememberMeHandlerInterface;

/**
 * Keeps the browser that changed the password or confirmed the new address signed in, while every other session of
 * the account ends (plan 31, R-31-39): a new session id and a token for the account at the security version the
 * change itself produced. The device of the session is the one the change moved to that version inside its
 * transaction. Used only for the session of the account that was changed.
 *
 * Nothing is read again here. When staff end the sessions, or anything else raises the version, after the change,
 * the token of this session names a version that is over, and the next request answers 401. When the device was no
 * longer there, because this browser signed out while the change was on its way, the change counts and the session
 * ends here: a sign-out is the last word.
 *
 * The device that goes on has no remembered sign-in any more, so the remember cookie of this browser is cleared with
 * the answer, whether the session goes on or ends.
 *
 * The session is as strong as before and no stronger: one that "stay signed in" restored stays a remembered session
 * unless the caller has just checked the password, so a link alone never gives the fresh sign-in that ending a
 * device asks for.
 */
final readonly class CustomerSessionRenewal
{
    public const string FIREWALL = 'customer';

    public function __construct(
        private TokenStorageInterface $tokens,
        #[Autowire(service: 'app.customer_remember_me')]
        private RememberMeHandlerInterface $rememberMe,
    ) {
    }

    /** @param bool $passwordChecked the caller compared the current password in this request */
    public function __invoke(Request $request, AccountChange $change, bool $passwordChecked): void
    {
        // The change took the remembered sign-in of every device of the account away, this one included, so the
        // cookie of this browser restores nothing any more. It goes with the answer (plan 31, section 5.2).
        $this->rememberMe->clearRememberMeCookie();

        if (!$change->deviceKept) {
            $request->getSession()->invalidate();
            $this->tokens->setToken(null);

            return;
        }
        $user = CustomerUser::of($change->account);
        $remembered = !$passwordChecked && $this->tokens->getToken() instanceof RememberMeToken;
        // The session keeps the id of its device, which is the same row as before.
        $request->getSession()->migrate(true);
        $this->tokens->setToken($remembered ? new RememberMeToken($user, self::FIREWALL) : new PostAuthenticationToken($user, self::FIREWALL, $user->getRoles()));
    }
}
