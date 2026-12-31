<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * `X-Content-Type-Options: nosniff` and `X-Frame-Options: deny` (the value API Platform uses) on every answer under `/api` (R-95-33). API Platform sets
 * them on the responses it renders itself; the problem responses of `ProblemJsonListener`, the 403 of the same-origin
 * guard, the security firewall's 401 and the framework's error pages are built elsewhere and would go without. nginx
 * adds nothing here (its `/api` location includes no `security-headers.inc`), so the application is the one place.
 */
#[AsEventListener(event: KernelEvents::RESPONSE, priority: -20)]
final readonly class ApiSecurityHeadersListener
{
    public function __invoke(ResponseEvent $event): void
    {
        $path = rawurldecode($event->getRequest()->getPathInfo());

        if ($event->isMainRequest() && ('/api' === $path || str_starts_with($path, '/api/'))) {
            $event->getResponse()->headers->add(['X-Content-Type-Options' => 'nosniff', 'X-Frame-Options' => 'deny']);
        }
    }
}
