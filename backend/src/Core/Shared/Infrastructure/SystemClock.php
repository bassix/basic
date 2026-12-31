<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure;

use App\Core\Shared\Application\Clock;

final readonly class SystemClock implements Clock
{
    public function now(): \DateTimeImmutable
    {
        return new \DateTimeImmutable();
    }
}
