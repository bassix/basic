<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * Answers exceptions of requests under /api with `application/problem+json` (RFC 9457).
 *
 * Runs before API Platform (priority -96), keeping resource errors generic even with debug enabled.
 * Symfony logs the exception before this listener; responses never contain exception texts, traces or paths.
 */
#[AsEventListener(event: KernelEvents::EXCEPTION, priority: -95)]
final readonly class ProblemJsonListener
{
    public const string CONTENT_TYPE = 'application/problem+json';

    private const array DETAILS = [
        Response::HTTP_BAD_REQUEST        => 'The request could not be understood.',
        Response::HTTP_UNAUTHORIZED       => 'Authentication is required for this resource.',
        Response::HTTP_FORBIDDEN          => 'Access to this resource is not allowed.',
        Response::HTTP_NOT_FOUND          => 'The requested resource was not found.',
        Response::HTTP_METHOD_NOT_ALLOWED => 'The HTTP method is not allowed for this resource.',
        Response::HTTP_CONFLICT           => 'The resource is not in a state that allows this request.',
        Response::HTTP_GONE               => 'This link is invalid or has expired.',
        Response::HTTP_TOO_MANY_REQUESTS  => 'Too many requests. Please try again later.',
    ];

    private const string DETAIL_CLIENT_ERROR = 'The request could not be processed.';

    private const string DETAIL_SERVER_ERROR = 'An internal error occurred. Please try again later.';

    public function __invoke(ExceptionEvent $event): void
    {
        if (!$event->isMainRequest() || !$this->isApiPath($event->getRequest()->getPathInfo())) {
            return;
        }

        $exception = $event->getThrowable();
        $status = match (true) {
            $exception instanceof Rejected               => $exception->reason->status(),
            $exception instanceof HttpExceptionInterface => $exception->getStatusCode(),
            default                                      => Response::HTTP_INTERNAL_SERVER_ERROR,
        };
        $headers = $exception instanceof HttpExceptionInterface ? $exception->getHeaders() : [];

        if ($exception instanceof Rejected && $exception->retryAfter > 0) {
            $headers['Retry-After'] = (string) $exception->retryAfter;
        }

        $problem = [
            'type'   => 'about:blank',
            'title'  => Response::$statusTexts[$status] ?? 'Error',
            'status' => $status,
            'detail' => self::DETAILS[$status] ?? ($status >= Response::HTTP_INTERNAL_SERVER_ERROR ? self::DETAIL_SERVER_ERROR : self::DETAIL_CLIENT_ERROR),
        ];

        if ($exception instanceof Rejected) {
            if (\in_array($exception->reason, [Rejection::InUse, Rejection::CustomerPagesUnavailable], true)) {
                $problem['type'] = $exception->reason->value;
            }
            // Preserve module_blog_required and the same problem shape for every validated manifest id.
            $problem['code'] = Rejection::ModuleRequired === $exception->reason && null !== $exception->requiredModule
                ? 'module_' . $exception->requiredModule . '_required'
                : $exception->reason->value;
            $problem += $exception->members;

            if ([] !== $exception->violations) {
                $problem['violations'] = $exception->violations;
            }
        }

        if ($exception instanceof OriginRefusedException) {
            $problem['code'] = OriginRefusedException::CODE;
            $problem['origin'] = $exception->publicOrigin;
        }

        $event->setResponse(new Response(
            json_encode($problem, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_SLASHES),
            $status,
            ['Content-Type' => self::CONTENT_TYPE] + $headers,
        ));
    }

    private function isApiPath(string $path): bool
    {
        $path = rawurldecode($path);

        return '/api' === $path || str_starts_with($path, '/api/');
    }
}
