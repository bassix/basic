<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Shared\Application\RequestArea;
use Psr\Log\LoggerInterface;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Security\Http\Event\LogoutEvent;
use Symfony\Component\Security\Http\Event\TokenDeauthenticatedEvent;

/**
 * Ends sessions on the server. The firewall reloads the account on every request (StaffUserProvider); when the security
 * version deviates or the account is no longer `active`, the stored session is destroyed, not just emptied, and the
 * request goes on anonymous (401 on staff resources, R-32-30). `POST /api/logout` answers 204; the firewall invalidates
 * the session (R-95-30). Records name the user id only, never the session id or the cookie (R-32-36).
 */
final readonly class SessionLifecycleListener
{
    /** The route of `POST /api/logout`, see SessionRouteController and the firewall `staff`. */
    private const string SIGN_OUT = 'api_logout';

    public function __construct(private LoggerInterface $securityLogger, private \App\Core\Identity\Application\SignedInDevices $devices)
    {
    }

    #[AsEventListener]
    public function onDeauthenticated(TokenDeauthenticatedEvent $event): void
    {
        $request = $event->getRequest();

        if (RequestArea::isCustomer($request->getPathInfo())) {
            // The customer area ends its own sessions (R-31-18).
            return;
        }
        $device = $request->getSession()->get(DeviceSession::KEY);

        // A sign-out has the last word also when a change of the same browser overtook it: the session is of the version
        // before then, and its device stands for the new one already. Without this the browser would stay signed in.
        if (self::SIGN_OUT === $request->attributes->get('_route') && \is_string($device)) {
            $this->devices->remove($device, $event->getOriginalToken()->getUserIdentifier());
        }
        $request->getSession()->invalidate();
        $this->securityLogger->info('Staff session ended after an access change.', ['event' => 'session_end', 'result' => 'revoked', 'userId' => $event->getOriginalToken()->getUserIdentifier()]);
    }

    #[AsEventListener(priority: 128)]
    public function onLogout(LogoutEvent $event): void
    {
        if (RequestArea::isCustomer($event->getRequest()->getPathInfo())) {
            return;
        }
        $user = $event->getToken()?->getUserIdentifier();

        if (null !== $user) {
            $id = $event->getRequest()->getSession()->get(DeviceSession::KEY);

            if (\is_string($id)) {
                $this->devices->remove($id, $user);
            }
            $this->securityLogger->info('Staff signed out.', ['event' => 'logout', 'result' => 'success', 'userId' => $user]);
        }
        $event->setResponse(new Response(null, Response::HTTP_NO_CONTENT, ['Cache-Control' => 'no-store']));
    }
}
