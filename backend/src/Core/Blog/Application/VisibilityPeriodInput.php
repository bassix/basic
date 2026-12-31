<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Shared\Application\VisibilityPeriodInput as SharedVisibilityPeriodInput;

/** Strict whole-second RFC 3339 instants, normalized before storage; the end is exclusive. */
final class VisibilityPeriodInput
{
    /** @param array<array-key, mixed> $input
     * @return array{?\DateTimeImmutable, ?\DateTimeImmutable} */
    public static function read(array $input, ?\DateTimeImmutable $from = null, ?\DateTimeImmutable $until = null, string $path = ''): array
    {
        return SharedVisibilityPeriodInput::read($input, $from, $until, $path);
    }
}
