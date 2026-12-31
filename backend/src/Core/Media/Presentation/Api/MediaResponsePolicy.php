<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\Exception\ServiceUnavailableHttpException;
use Symfony\Component\HttpKernel\KernelEvents;

/** Includes errors before routing/authentication, preventing debug, path and cache leaks. */
final readonly class MediaResponsePolicy
{
    private const array STORAGE_PATHS = ['/media/', '/_media/', '/private/', '/protected/', '/public/', '/var/media/', '/backend/var/media/'];

    #[AsEventListener(event: KernelEvents::EXCEPTION, priority: -94)]
    public function error(ExceptionEvent $event): void
    {
        $path = $this->decodedPath($event->getRequest()->getPathInfo());

        if (!$event->isMainRequest() || !array_any(self::STORAGE_PATHS, static fn (string $prefix): bool => str_starts_with($path, $prefix))) {
            return;
        }
        $error = $event->getThrowable();
        $status = $error instanceof HttpExceptionInterface ? $error->getStatusCode() : 503;
        // A lookup that lost against another writer says when to come back (ContentionListener, #3100).
        $retry = $error instanceof ServiceUnavailableHttpException ? $error->getHeaders() : [];
        $event->setResponse(new Response('', $status, ['Cache-Control' => 'private, no-store'] + $retry));
    }

    #[AsEventListener(event: KernelEvents::RESPONSE, priority: -20)]
    public function cache(ResponseEvent $event): void
    {
        $path = $this->decodedPath($event->getRequest()->getPathInfo());

        if ($event->isMainRequest() && (array_any(self::STORAGE_PATHS, static fn (string $prefix): bool => str_starts_with($path, $prefix)) || str_starts_with($path, '/api/admin/media/'))) {
            $response = $event->getResponse();

            if (!str_starts_with($path, '/media/') || $response->getStatusCode() >= 400) {
                $response->headers->set('Cache-Control', 'private, no-store');
            }
            $response->headers->remove('X-Sendfile');
            $response->headers->remove('X-Accel-Redirect');
        }
    }
    private function decodedPath(string $path): string
    {
        for ($round = 0; $round < 3; ++$round) {
            $path = rawurldecode($path);
        }

        return $path;
    }
}
