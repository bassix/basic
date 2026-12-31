<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

final class HomeTarget
{
    public static function builtin(string $type, string $value): bool
    {
        return 'page' === $type && \in_array($value, ['', 'home'], true);
    }
}
