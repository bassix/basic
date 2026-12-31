<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Shared by token link builders, controller routes and log redaction, including frontend request paths. */
final class SensitiveRoutePaths
{
    public const array NEWSLETTER_TOKEN_PREFIXES = [
        'confirm'     => '/newsletter/confirm/',
        'unsubscribe' => '/newsletter/unsubscribe/',
        'preferences' => '/newsletter/preferences/',
    ];
}
