<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use Psr\Log\LogLevel;
use Symfony\Component\HttpKernel\Attribute\WithLogLevel;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;

/** A well-formed mutation from a foreign origin. Never carry request headers or content into the problem. */
#[WithLogLevel(LogLevel::DEBUG)]
final class OriginRefusedException extends AccessDeniedHttpException
{
    public const string CODE = 'origin_refused';

    public function __construct(public readonly string $publicOrigin)
    {
        parent::__construct('Mutation origin refused.');
    }
}
