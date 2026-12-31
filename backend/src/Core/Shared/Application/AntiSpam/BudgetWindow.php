<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

use Symfony\Component\RateLimiter\LimiterStateInterface;

/**
 * A fixed-window budget on the application clock, stored like any limiter state (R-95-12). `reserve()` takes one unit
 * before the guarded work, so parallel requests can never overrun the limit; `settle()` keeps it as a failure or gives
 * it back to the window it came from. With the backoff, an exhausted budget blocks the key for the next step of `LADDER` (Fibonacci minutes capped at 60,
 * never longer) and then starts over; a day without a failure returns to the first step, so a stranger can never lock
 * the owner out for good. Times are Unix seconds.
 */
final class BudgetWindow implements LimiterStateInterface
{
    public const array LADDER = [60, 120, 180, 300, 480, 780, 1260, 2040, 3300, 3600];

    public const int RESET_AFTER = 86400;

    private int $count = 0;

    private int $windowStart = 0;

    private int $trips = 0;

    private int $blockedUntil = 0;

    private int $lastFailure = 0;

    public function __construct(private readonly string $id)
    {
    }

    public function getId(): string
    {
        return $this->id;
    }

    public function count(): int
    {
        return $this->count;
    }

    public function windowStart(): int
    {
        return $this->windowStart;
    }

    /** The row outlives the last change by the reset period; the storage removes it afterwards. */
    public function getExpirationTime(): int
    {
        return self::RESET_AFTER;
    }

    /**
     * Takes one unit: 0 when admitted, otherwise the wait in seconds (with the backoff, the block it just set).
     *
     * @phpstan-impure
     */
    public function reserve(int $now, int $limit, int $interval, bool $backoff = false): int
    {
        if ($this->blockedUntil > $now) {
            return $this->blockedUntil - $now;
        }

        if ($now - $this->lastFailure >= self::RESET_AFTER) {
            $this->trips = 0;
        }

        if ($now - $this->windowStart >= $interval) {
            $this->windowStart = $now;
            $this->count = 0;
        }

        if ($this->count < $limit) {
            ++$this->count;

            return 0;
        }

        if (!$backoff) {
            return $this->windowStart + $interval - $now;
        }

        $block = self::LADDER[min($this->trips, \count(self::LADDER) - 1)];
        ++$this->trips;
        $this->blockedUntil = $now + $block;
        $this->windowStart = $this->blockedUntil;
        $this->count = 0;

        return $block;
    }

    /**
     * A failure keeps the unit reserved at `$reservedAt`; anything else gives it back, but only to the window it was taken
     * from (a window that has rolled over or a block since then owes nothing).
     */
    public function settle(int $now, bool $failed, int $reservedAt): void
    {
        if ($failed) {
            $this->lastFailure = $now;
        } elseif ($reservedAt >= $this->windowStart && $this->count > 0) {
            --$this->count;
        }
    }
}
