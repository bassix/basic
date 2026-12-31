<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Http;

use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Doctrine\DBAL\Exception\ConnectionException;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * The gate of the modules asks the database before a request reaches its route. With the database away it cannot check
 * the module and lets nothing pass; under /api the answer is then 503 `store_unavailable` with `Retry-After` instead of
 * a fault of the server (#3100). Only a lost or refused connection met at the gate counts: the same failure further
 * inside, and another failure at the gate, answer as before.
 *
 * The priority lies behind the logging of the kernel (0) and in front of ProblemJsonListener (-95).
 */
#[AsEventListener(event: KernelEvents::EXCEPTION, priority: -90)]
final readonly class UncheckedModuleListener
{
    /** As long as the pages of the website ask a visitor to wait for a database that is away. */
    private const int RETRY_AFTER_SECONDS = 5;

    public function __invoke(ExceptionEvent $event): void
    {
        $failure = $event->getThrowable();
        $request = $event->getRequest();
        $path = rawurldecode($request->getPathInfo());

        if ($event->isMainRequest()
            && $failure instanceof ConnectionException
            && $failure === $request->attributes->get(ModuleGate::UNCHECKED)
            && ('/api' === $path || str_starts_with($path, '/api/'))) {
            $event->setThrowable(new Rejected(Rejection::StoreUnavailable, retryAfter: self::RETRY_AFTER_SECONDS, previous: $failure));
        }
    }
}
