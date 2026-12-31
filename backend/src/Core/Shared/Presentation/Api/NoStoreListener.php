<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use App\Core\Shared\Application\RequestArea;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * Every response of the form token, of the contact form and of its no-JS adapter, of login, logout, `/api/me`, `/api/session`, the invitation acceptance, password recovery, the usage telemetry (`POST /api/telemetry`), the newsletter POSTs and the
 * admin API is `no-store` (R-95-11, R-31-11, R-32-32, R-32-24, R-32-15):
 * successes carry it from the operation or the controller, this listener adds it to errors (problem responses, 405,
 * the framework's error page) and to `HEAD` and `OPTIONS` answers. The contact receipt names no resource, so the
 * generated `Content-Location` (a random skolem IRI) is dropped from it.
 */
#[AsEventListener(event: KernelEvents::RESPONSE, priority: -10)]
final readonly class NoStoreListener
{
    private const array PATHS = ['/api/forms/token', '/api/contact', '/contact', '/contact/thanks', '/api/login', '/api/logout', '/api/me', '/api/session', '/api/invitations/accept', '/api/invitations/check', '/api/password/check', '/api/password/forgot', '/api/password/reset', '/api/telemetry', '/api/newsletter/subscribe', '/api/newsletter/confirm', '/api/newsletter/unsubscribe', '/api/newsletter/preferences', '/api/newsletter/preferences/read'];

    public function __invoke(ResponseEvent $event): void
    {
        // Decoded like the router and ActionGuard decode it: `/api/%61dmin/…` is an admin route too.
        $path = rawurldecode($event->getRequest()->getPathInfo());

        $privatePath = \in_array($path, self::PATHS, true)
            || '/api/comments/submissions' === $path
            || str_starts_with($path, '/api/account/')
            || str_starts_with($path, '/api/admin/')
            || str_starts_with($path, '/api/me/')
            || '/api/login/confirm' === $path
            // The customer area as a whole, successes and errors (plan 31, R-31-11, AK-31-10); a path that only decodes
            // into it (CustomerAreaGate answers 404) is covered as well.
            || RequestArea::isCustomer($event->getRequest()->getPathInfo())
            || RequestArea::shadows($event->getRequest()->getPathInfo());

        if ($event->isMainRequest() && $privatePath) {
            $event->getResponse()->headers->set('Cache-Control', 'no-store');
            $event->getResponse()->headers->remove('Content-Location');
        }
    }
}
