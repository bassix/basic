<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Http;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Infrastructure\Persistence\Contention;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\Exception\ServiceUnavailableHttpException;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * A write that the database ended for another writer, and that no place answered, is no fault of the server: the same
 * request a moment later can succeed, so the answer is 503 with `Retry-After`, under /api as `store_unavailable`
 * (#3100). It sees only failures that nobody answered; a place that answers for itself keeps its answer.
 *
 * The priority lies behind the logging of the kernel (0), so the log holds the failure as before, and in front of the
 * listeners that answer (MediaResponsePolicy -94, ProblemJsonListener -95).
 */
#[AsEventListener(event: KernelEvents::EXCEPTION, priority: -90)]
final readonly class ContentionListener
{
    private const int RETRY_AFTER_SECONDS = 1;

    public function __invoke(ExceptionEvent $event): void
    {
        $failure = $event->getThrowable();

        if (!$event->isMainRequest() || !Contention::in($failure)) {
            return;
        }

        $path = rawurldecode($event->getRequest()->getPathInfo());

        // Under /api the problem JSON writes the answer, elsewhere Symfony's answer to an HTTP exception does.
        $event->setThrowable('/api' === $path || str_starts_with($path, '/api/')
            ? new Rejected(Rejection::StoreUnavailable, retryAfter: self::RETRY_AFTER_SECONDS, previous: $failure)
            : new ServiceUnavailableHttpException(self::RETRY_AFTER_SECONDS, previous: $failure));
    }
}
