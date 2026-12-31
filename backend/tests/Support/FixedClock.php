<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\Clock;

/** The test container's clock: `date.year` is 2031 in every functional test. */
final readonly class FixedClock implements Clock
{
    public function __construct(private string $at = '2031-03-04 10:00:00')
    {
    }

    public function now(): \DateTimeImmutable
    {
        return new \DateTimeImmutable($this->at, new \DateTimeZone('UTC'));
    }
}
