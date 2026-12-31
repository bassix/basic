<?php

declare(strict_types=1);

namespace App\Tests\Unit\Insights;

use App\Core\Insights\Application\CompactUsage;
use App\Core\Insights\Application\InsightsPolicy;
use App\Core\Insights\Application\UsageCounts;
use App\Core\Insights\Infrastructure\Scheduler\CompactUsageTask;
use App\Core\Insights\Infrastructure\Scheduler\PurgeUsageTask;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;

#[Group('critical')]
final class ModuleOffRetentionTest extends TestCase
{
    use \App\Tests\Support\StatisticsModules;

    public function testOffSkipsAggregationAndKeepsTheExistingRetentionPurge(): void
    {
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturn(false);
        $definitions = ModuleManifest::load(__DIR__ . '/../../../config/modules.yaml', __FILE__ . '.absent');
        $modules = new ModuleGate($definitions, $states, new NullLogger());
        $counts = self::createMock(UsageCounts::class);
        $counts->expects(self::never())->method('add');
        $counts->expects(self::never())->method('fold');
        $counts->expects(self::once())->method('purgeBefore')->with('2030-01-28')->willReturn(1);
        $logger = self::createMock(LoggerInterface::class);
        $logger->expects(self::once())->method('info')->with('Usage statistics compacted.', ['folded' => 0, 'deleted' => 1]);
        self::assertFalse($modules->allowsJob(CompactUsageTask::class));
        self::assertTrue($modules->allowsJob(PurgeUsageTask::class));
        $task = new PurgeUsageTask(new CompactUsage($counts, new InsightsPolicy(new \App\Core\Insights\Infrastructure\SettingsUsagePolicy(self::createStub(ModuleSettings::class), $modules, self::siteSetup())), new FixedClock()), $logger);
        $task();
    }
}
