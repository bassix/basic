<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\Clock;

/** A clock the test moves by hand: the crash window and the claim timeout are measured against it. */
final class MutableClock implements Clock
{
    private \DateTimeImmutable $now;

    public function __construct(string $at = '2031-03-04 10:00:00')
    {
        $this->now = new \DateTimeImmutable($at, new \DateTimeZone('UTC'));
    }

    public function now(): \DateTimeImmutable
    {
        return $this->now;
    }

    public function advance(int $seconds): void
    {
        $this->now = $this->now->modify(\sprintf('%+d seconds', $seconds));
    }
}
