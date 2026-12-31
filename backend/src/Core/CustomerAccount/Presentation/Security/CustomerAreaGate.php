<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Security;

use App\Core\Shared\Application\RequestArea;
use Psr\Log\LoggerInterface;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\KernelEvents;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\User\UserInterface;

/**
 * Keeps the two areas apart beyond the firewalls (plan 31, section 5).
 *
 * Before the origin check, the router and the firewalls: a path that only the router's whole-path decoding would read
 * as a customer route (`/api/customer%2Flogin`) is unknown, 404. It lies outside the customer firewall, so no customer
 * route may answer it.
 *
 * After the firewalls and before the action guard: a principal of the other area is dropped. The firewalls already
 * keep their sessions in separate tables under separate cookies, so this never fires in a correct setup; it is the
 * second lock on the riskiest point, and it logs when it does.
 */
final readonly class CustomerAreaGate
{
    public function __construct(private TokenStorageInterface $tokens, private LoggerInterface $securityLogger)
    {
    }

    #[AsEventListener(event: KernelEvents::REQUEST, priority: 63)]
    public function refuseShadowPath(RequestEvent $event): void
    {
        if ($event->isMainRequest() && RequestArea::shadows($event->getRequest()->getPathInfo())) {
            throw new NotFoundHttpException();
        }
    }

    #[AsEventListener(event: KernelEvents::REQUEST, priority: 7)]
    public function dropForeignPrincipal(RequestEvent $event): void
    {
        $user = $this->tokens->getToken()?->getUser();

        if (!$event->isMainRequest() || !$user instanceof UserInterface) {
            return;
        }

        if (RequestArea::isCustomer($event->getRequest()->getPathInfo()) !== $user instanceof CustomerUser) {
            $this->tokens->setToken(null);
            $this->securityLogger->warning('A principal of the other area was dropped.', ['event' => 'area_mismatch', 'result' => 'refused']);
        }
    }
}
