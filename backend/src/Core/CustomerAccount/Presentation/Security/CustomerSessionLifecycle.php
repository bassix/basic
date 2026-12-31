<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Security;

use App\Core\Identity\Application\Area\SessionDevice;
use App\Core\Shared\Application\RequestArea;
use Psr\Log\LoggerInterface;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Security\Http\Event\LogoutEvent;
use Symfony\Component\Security\Http\Event\TokenDeauthenticatedEvent;

/**
 * Ends customer sessions on the server, in the customer area only (plan 31, R-31-18, R-31-25). The firewall reloads
 * the account on every request (CustomerUserProvider); when the security version deviates or the account can no longer
 * be used, the stored session is destroyed and the request goes on signed out. `POST /api/customer/logout` answers 204
 * with or without a session; the device of the session is removed, which also ends its "stay signed in", the firewall
 * invalidates the customer session and clears the remember cookie. Records name the account id only.
 *
 * A sign-out is the last word (R-31-39). A session whose account has just moved to a new security version is ended
 * before the sign-out is handled, and the device it names may be the one a new password of the same browser, still
 * on its way, has moved to that version. So a sign-out removes the device of its session in that case too, and the
 * session that change starts afterwards finds no device.
 */
final readonly class CustomerSessionLifecycle
{
    public function __construct(private LoggerInterface $securityLogger, private SessionDevice $device)
    {
    }

    #[AsEventListener]
    public function onDeauthenticated(TokenDeauthenticatedEvent $event): void
    {
        if (!RequestArea::isCustomer($event->getRequest()->getPathInfo())) {
            return;
        }
        $request = $event->getRequest();

        if (RequestArea::signsOut($request->getMethod(), $request->getPathInfo())) {
            // Before the session is cleared, which names the device.
            $this->device->end();
        }
        $request->getSession()->invalidate();
        $this->securityLogger->info('Customer session ended after an access change.', ['event' => 'customer_session_end', 'result' => 'revoked', 'accountId' => $event->getOriginalToken()->getUserIdentifier()]);
    }

    #[AsEventListener(priority: 128)]
    public function onLogout(LogoutEvent $event): void
    {
        if (!RequestArea::isCustomer($event->getRequest()->getPathInfo())) {
            return;
        }
        $account = $event->getToken()?->getUserIdentifier();

        if (null !== $account) {
            // Before the firewall clears the session, which names the device.
            $this->device->end();
            $this->securityLogger->info('Customer signed out.', ['event' => 'customer_logout', 'result' => 'success', 'accountId' => $account]);
        }
        $event->setResponse(new Response(null, Response::HTTP_NO_CONTENT, ['Cache-Control' => 'no-store']));
    }
}
