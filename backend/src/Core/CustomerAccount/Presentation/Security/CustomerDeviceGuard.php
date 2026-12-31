<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Security;

use App\Core\Identity\Application\Area\SessionDevice;
use App\Core\Shared\Application\RequestArea;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\KernelEvents;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AuthenticationCredentialsNotFoundException;

/**
 * Every request of a signed-in customer needs the device of its session (plan 31, R-31-18, R-31-21): a device that
 * was ended on another device, by staff, by a new password or by a detected replay ends this session here, in the
 * customer table only. An open row then answers as for a visitor, every other row with 401. One indexed lookup per
 * request; a remembered sign-in reuses the row its token was read from.
 */
#[AsEventListener(event: KernelEvents::REQUEST, priority: 7)]
final readonly class CustomerDeviceGuard
{
    public function __construct(private TokenStorageInterface $tokens, private SessionDevice $device)
    {
    }

    public function __invoke(RequestEvent $event): void
    {
        $request = $event->getRequest();
        $user = $this->tokens->getToken()?->getUser();

        if (!$event->isMainRequest() || !$user instanceof CustomerUser || !RequestArea::isCustomer($request->getPathInfo())) {
            return;
        }

        if ($this->device->holds($user->id, $user->securityVersion)) {
            return;
        }
        $request->getSession()->invalidate();
        $this->tokens->setToken(null);

        if (null !== RequestArea::openRow($request->getMethod(), $request->getPathInfo())) {
            return;
        }

        throw new AuthenticationCredentialsNotFoundException('The device has ended.');
    }
}
