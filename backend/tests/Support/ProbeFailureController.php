<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\HttpFoundation\Response;

/**
 * Throws an exception whose text and stack trace must never reach a response.
 */
final class ProbeFailureController
{
    public const string SECRET = 'canary-secret-dsn mysql://root:hunter2@db.internal/app';

    public function __invoke(): Response
    {
        throw new \RuntimeException(self::SECRET);
    }
}
