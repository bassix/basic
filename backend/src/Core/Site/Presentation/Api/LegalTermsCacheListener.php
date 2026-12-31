<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * A legal page changes without a deploy: the terms page exists only while `legal.terms` is on (R-23-03) and every page
 * follows its published revision (SR-07). The 200 answer must be revalidated on every use (`no-cache` with the ETag, so
 * an unchanged page still costs only a 304) instead of being kept public for 60 seconds: otherwise a shared cache would
 * keep serving the old text, or the page after the switch is turned off, after a publish. The 404 of the off state is `no-store`.
 */
#[AsEventListener(event: KernelEvents::RESPONSE, priority: -10)]
final readonly class LegalTermsCacheListener
{
    public function __invoke(ResponseEvent $event): void
    {
        $response = $event->getResponse();

        if ($event->isMainRequest() && ($response->isSuccessful() || Response::HTTP_NOT_MODIFIED === $response->getStatusCode()) && 1 === preg_match('#^/api/legal/[^/]+/[^/]+$#', rawurldecode($event->getRequest()->getPathInfo()))) {
            $response->headers->set('Cache-Control', 'no-cache');
        }
    }
}
