<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\AntiSpam;

use App\Core\Shared\Application\AntiSpam\BudgetCheck;
use App\Core\Shared\Application\AntiSpam\IntakeCounter;
use App\Core\Shared\Application\AntiSpam\Result;
use App\Core\Shared\Application\QueueBacklog;
use App\Tests\Support\FixedAntiSpamSettings;
use App\Tests\Support\FixedClock;
use App\Tests\Support\Submissions;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class BudgetCheckTest extends TestCase
{
    use Submissions;

    public function testBelowBothBudgetsTheSubmissionPassesAndTheIntakeWindowIsTheLastHour(): void
    {
        $since = null;
        $intake = new class($since) implements IntakeCounter {
            public function __construct(public ?\DateTimeImmutable $since)
            {
            }

            public function acceptedSince(\DateTimeImmutable $since): int
            {
                $this->since = $since;

                return 49;
            }
        };

        self::assertNull(new BudgetCheck($intake, $this->queue(249), new FixedAntiSpamSettings(intakePerHour: 50, queueMax: 250), new FixedClock())->check(self::submission('s', 1)));
        self::assertSame('2031-03-04 09:00:00', $intake->since?->format('Y-m-d H:i:s'));
    }

    public function testReachingTheIntakeBudgetFromTheSettingsExceedsIt(): void
    {
        $verdict = new BudgetCheck($this->intake(7), $this->queue(0), new FixedAntiSpamSettings(intakePerHour: 7), new FixedClock())->check(self::submission('s', 1));

        self::assertSame(Result::BudgetExceeded, $verdict?->result);
        self::assertSame('intake', $verdict->reason);
        self::assertSame(BudgetCheck::RETRY_AFTER, $verdict->retryAfter);
        self::assertNull(new BudgetCheck($this->intake(7), $this->queue(0), new FixedAntiSpamSettings(intakePerHour: 8), new FixedClock())->check(self::submission('s', 1)));
    }

    public function testReachingTheQueueBudgetFromTheSettingsExceedsIt(): void
    {
        $verdict = new BudgetCheck($this->intake(0), $this->queue(12), new FixedAntiSpamSettings(queueMax: 12), new FixedClock())->check(self::submission('s', 1));

        self::assertSame(Result::BudgetExceeded, $verdict?->result);
        self::assertSame('queue', $verdict->reason);
        self::assertNull(new BudgetCheck($this->intake(0), $this->queue(12), new FixedAntiSpamSettings(queueMax: 13), new FixedClock())->check(self::submission('s', 1)));
    }

    private function intake(int $count): IntakeCounter
    {
        return new readonly class($count) implements IntakeCounter {
            public function __construct(private int $count)
            {
            }

            public function acceptedSince(\DateTimeImmutable $since): int
            {
                return $this->count;
            }
        };
    }

    private function queue(int $count): QueueBacklog
    {
        return new readonly class($count) implements QueueBacklog {
            public function __construct(private int $count)
            {
            }

            public function queued(): int
            {
                return $this->count;
            }
        };
    }
}
