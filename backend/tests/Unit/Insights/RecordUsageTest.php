<?php

declare(strict_types=1);

namespace App\Tests\Unit\Insights;

use App\Core\Insights\Application\DailyVisitors;
use App\Core\Insights\Application\InsightsDisabled;
use App\Core\Insights\Application\RecordUsage;
use App\Core\Insights\Application\UsageCounts;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;

#[Group('critical')]
final class RecordUsageTest extends TestCase
{
    use \App\Tests\Support\StatisticsModules;

    public function testSwitchedOffNothingIsReadLimitedOrCounted(): void
    {
        $counts = $this->createMock(UsageCounts::class);
        $counts->expects(self::never())->method('add');
        $limiter = $this->createMock(RateLimiterFactoryInterface::class);
        $limiter->expects(self::never())->method('create');
        $policy = self::disabledInsights();
        $record = new RecordUsage($policy, $counts, self::createStub(DailyVisitors::class), new FixedClock(), $limiter, $limiter, ['en'], 'https://example.org');

        $this->expectException(InsightsDisabled::class);
        $record('203.0.113.10', 'Mozilla/5.0', ['event' => 'pageview', 'path' => '/en']);
    }
}
