<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api;

use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

#[AsEventListener(event: KernelEvents::RESPONSE, priority: -10)]
final readonly class BlogCacheListener
{
    public function __invoke(ResponseEvent $event): void
    {
        $request = $event->getRequest();

        if (!$request->isMethodCacheable() || !str_starts_with($request->getPathInfo(), '/api/blog/')) {
            return;
        }
        $response = $event->getResponse();

        if (!\in_array($response->getStatusCode(), [200, 304], true)) {
            $response->headers->set('Cache-Control', 'private, no-store');

            return;
        }
        // A new schedule can predate an already-issued TTL. Validators must run on every use.
        $response->setPublic()->setMaxAge(60);
        $response->headers->addCacheControlDirective('no-cache');
    }
}
