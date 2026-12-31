<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Shared\Application\RequestArea;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\KernelEvents;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Security\Core\User\UserInterface;

/**
 * Checks the declared action of every request under `/api/admin/**` and `/api/me**`, of every request of the customer
 * area `/api/customer/**` that is not one of its open rows (plan 31, R-31-14, R-31-22), and of any other route that
 * declares one (R-95-35a): after the router and
 * the firewall (priority 8), before any controller, provider or body decoding. A route without exactly one action is
 * refused like a denied action; anonymous requests end at the firewall's entry point with 401, signed-in ones with a
 * generic 403 problem without data (ProblemJsonListener). An HTTP refusal for authenticated users also covers
 * remembered sessions: a new password sign-in cannot grant a missing permission.
 */
#[AsEventListener(event: KernelEvents::REQUEST, priority: 6)]
final readonly class ActionGuard
{
    public function __construct(private AuthorizationCheckerInterface $authorization, private TokenStorageInterface $tokens)
    {
    }

    public function __invoke(RequestEvent $event): void
    {
        $request = $event->getRequest();
        $declared = $request->attributes->get(ActionMatrix::ACTION);

        // The router matches the decoded path, so the guard does too (`/api/%61dmin/…` is an admin route). The customer
        // area is classified by the shared function (R-31-11): every row there that is not open needs an action.
        if (!$event->isMainRequest() || (null === $declared && !ActionMatrix::guards(rawurldecode($request->getPathInfo())) && !ActionMatrix::guardsCustomer($request->getMethod(), $request->getPathInfo()))) {
            return;
        }
        $action = ActionMatrix::actionOf($declared);
        $principal = $this->tokens->getToken()?->getUser();

        // The second lock between the areas (plan 31, R-31-10, R-31-12): a staff account is refused on a route of the
        // customer area and every other principal on a route outside it, also where the voter would grant the action.
        // The own-account routes of today declare `account.*`, which a customer account holds too. The firewalls give
        // each area its own session and CustomerAreaGate answers a shadowing path first, so with both in place no
        // such principal arrives here: this refusal only fires when one of them is missing, and it stays for that day.
        if ($principal instanceof UserInterface && RequestArea::isCustomer($request->getPathInfo()) === $principal instanceof AccountIdentity) {
            throw new AccessDeniedHttpException();
        }

        $admin = 1 === preg_match('~^/api/admin(?:/|$)~', rawurldecode($request->getPathInfo()));

        if (($admin && !$this->authorization->isGranted('admin.access')) || null === $action || !$this->authorization->isGranted($action)) {
            if ($this->authorization->isGranted('IS_AUTHENTICATED')) {
                throw new AccessDeniedHttpException();
            }

            throw new AccessDeniedException();
        }

        if (in_array($request->getMethod(), ['GET', 'HEAD', 'OPTIONS'], true) || $this->authorization->isGranted('IS_AUTHENTICATED_FULLY')) {
            return;
        }

        if (FreshActions::requires(ActionMatrix::fresh($request->attributes->get(ActionMatrix::FRESH)), $request)) {
            throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::PasswordConfirmationRequired);
        }
    }
}
