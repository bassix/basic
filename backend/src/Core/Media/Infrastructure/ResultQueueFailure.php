<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

final class ResultQueueFailure extends \RuntimeException
{
    public function __construct(\Throwable $previous)
    {
        parent::__construct('Queue unavailable.', previous: $previous);
    }

    public static function caused(?\Throwable $error): bool
    {
        return $error instanceof self || $error?->getPrevious() instanceof self;
    }
}
