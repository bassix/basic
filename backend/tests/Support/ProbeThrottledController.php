<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\TooManyRequestsHttpException;

/**
 * Throws an HTTP exception whose status and Retry-After header must be kept in the problem response.
 */
final class ProbeThrottledController
{
    public function __invoke(): Response
    {
        throw new TooManyRequestsHttpException(60, 'throttle-secret-message');
    }
}
