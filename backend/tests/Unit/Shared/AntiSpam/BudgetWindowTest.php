<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\AntiSpam;

use App\Core\Shared\Application\AntiSpam\BudgetWindow;
use App\Tests\Support\MutableClock;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** Budget windows on a controlled clock (R-95-12): reservation, refund, and the backoff ladder Fibonacci minutes capped at 60. */
#[Group('critical')]
final class BudgetWindowTest extends TestCase
{
    private const int LIMIT = 20;

    private const int HOUR = 3600;

    public function testTheBlockFollowsFibonacciMinutesAndNeverExceedsSixty(): void
    {
        $clock = new MutableClock();
        $window = new BudgetWindow('login_account-key');

        foreach ([60, 120, 180, 300, 480, 780, 1260, 2040, 3300, 3600, 3600, 3600] as $expected) {
            self::assertSame($expected, $this->exhaust($window, $clock));
            $clock->advance($expected - 1);
            self::assertSame(1, $this->reserve($window, $clock), 'Still blocked one second before the step ends.');
            $clock->advance(1);
        }
        self::assertSame(0, $this->reserve($window, $clock));
    }

    public function testADayWithoutAFailureStartsTheLadderAgain(): void
    {
        $clock = new MutableClock();
        $window = new BudgetWindow('login_account-key');
        $this->exhaust($window, $clock);
        $clock->advance(60);
        self::assertSame(120, $this->exhaust($window, $clock));

        $clock->advance(120);
        $this->failOnce($window, $clock);
        $clock->advance(BudgetWindow::RESET_AFTER - 1);
        self::assertSame(180, $this->exhaust($window, $clock), 'A failure within the day keeps the step.');

        $clock->advance(180 + BudgetWindow::RESET_AFTER);
        self::assertSame(60, $this->exhaust($window, $clock));
    }

    public function testAReservationCountsUntilItIsGivenBack(): void
    {
        $clock = new MutableClock();
        $window = new BudgetWindow('login_global-all');

        self::assertSame(0, $window->reserve($this->now($clock), 2, self::HOUR));
        self::assertSame(0, $window->reserve($this->now($clock), 2, self::HOUR));
        self::assertSame(self::HOUR, $window->reserve($this->now($clock), 2, self::HOUR), 'Two requests in flight use up a budget of two.');

        $window->settle($this->now($clock), false, $this->now($clock));
        $clock->advance(100);
        self::assertSame(0, $window->reserve($this->now($clock), 2, self::HOUR), 'A success gave its unit back.');
        self::assertSame(self::HOUR - 100, $window->reserve($this->now($clock), 2, self::HOUR));
        $clock->advance(self::HOUR - 100);
        self::assertSame(0, $window->reserve($this->now($clock), 2, self::HOUR), 'A new window starts.');

        $old = $this->now($clock) - 1;
        $window->settle($this->now($clock), false, $old);
        self::assertSame(self::HOUR, $window->reserve($this->now($clock), 1, self::HOUR), 'A unit of the previous window is not refunded into this one.');
        self::assertSame(BudgetWindow::RESET_AFTER, $window->getExpirationTime());
        self::assertSame('login_global-all', $window->getId());
    }

    /** Fails until the budget trips within one window and returns the block it set. */
    private function exhaust(BudgetWindow $window, MutableClock $clock): int
    {
        for ($i = 1; $i <= self::LIMIT; ++$i) {
            $this->failOnce($window, $clock);
        }

        return $this->reserve($window, $clock);
    }

    private function failOnce(BudgetWindow $window, MutableClock $clock): void
    {
        self::assertSame(0, $this->reserve($window, $clock));
        $window->settle($this->now($clock), true, $this->now($clock));
    }

    private function reserve(BudgetWindow $window, MutableClock $clock): int
    {
        return $window->reserve($this->now($clock), self::LIMIT, self::HOUR, true);
    }

    private function now(MutableClock $clock): int
    {
        return $clock->now()->getTimestamp();
    }
}
