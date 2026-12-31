<?php

declare(strict_types=1);

namespace App\Tests\Integration\Insights;

use App\Core\Insights\Application\CompactUsage;
use App\Core\Insights\Application\InsightsPolicy;
use App\Core\Insights\Application\ReadUsage;
use App\Core\Insights\Application\UsageCounts;
use App\Core\Insights\Application\UsageMetric;
use App\Core\Insights\Infrastructure\Scheduler\CompactUsageTask;
use App\Core\Insights\Infrastructure\Scheduler\PurgeUsageTask;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\ModuleSwitches;
use App\Tests\Support\FixedClock;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\TestWith;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** The counters on the migrated table of the selected engine: increments, the per-day cap, the daily fold, the retention and the dashboard read. */
final class UsageStoreTest extends KernelTestCase
{
    private const string TODAY = '2031-03-04';

    public function testACounterIsIncrementedAndANewBucketBeyondTheCapIsBookedAsOther(): void
    {
        $counts = $this->counts();

        foreach (['/en/a', '/en/a', '/en/b', '/en/c', '/en/d', '/en/a'] as $path) {
            $counts->add(self::TODAY, UsageMetric::Page, $path, 3);
        }
        $counts->add(self::TODAY, UsageMetric::Views, UsageMetric::TOTAL, 3);
        $counts->add(self::TODAY, UsageMetric::Views, UsageMetric::TOTAL, 3);

        $rows = array_column($this->rows(self::TODAY, self::TODAY), 'hits', 'bucket');
        self::assertSame(['/en/a' => 3, '/en/b' => 1, '/en/c' => 1, 'other' => 1, 'all' => 2], $rows);
    }

    public function testTheDashboardReadSumsTheRangeRanksAndLeavesTheFoldedRestOut(): void
    {
        $counts = $this->counts();
        $rows = [
            ['2031-03-04', UsageMetric::Visitors, UsageMetric::TOTAL, 2], ['2031-03-04', UsageMetric::Views, UsageMetric::TOTAL, 5],
            ['2031-03-01', UsageMetric::Visitors, UsageMetric::TOTAL, 4], ['2031-03-01', UsageMetric::Views, UsageMetric::TOTAL, 6],
            ['2031-02-10', UsageMetric::Visitors, UsageMetric::TOTAL, 7], ['2031-02-10', UsageMetric::Views, UsageMetric::TOTAL, 9],
            ['2031-03-04', UsageMetric::Page, '/en', 3], ['2031-03-01', UsageMetric::Page, '/en', 1], ['2031-03-04', UsageMetric::Page, '/en/about', 2],
            ['2031-03-04', UsageMetric::Page, UsageMetric::OTHER, 9], ['2031-02-10', UsageMetric::Page, '/en/old', 9],
            ['2031-03-04', UsageMetric::Referrer, 'search.example', 2], ['2031-03-04', UsageMetric::NotFound, '/wp-login.php', 4],
            ['2031-03-04', UsageMetric::NotFound, UsageMetric::OTHER, 2],
        ];

        foreach ($rows as [$day, $metric, $bucket, $hits]) {
            for ($i = 0; $i < $hits; ++$i) {
                $counts->add($day, $metric, $bucket, 500);
            }
        }

        $week = ($this->read())('7d');
        self::assertSame([self::TODAY, '2031-02-26', 6, 11], [$week['to'], $week['from'], $week['visitors'], $week['pageViews']]);
        self::assertCount(7, $week['daily']);
        self::assertSame([['name' => '/en', 'hits' => 4], ['name' => '/en/about', 'hits' => 2]], $week['pages']);
        self::assertSame([['name' => 'search.example', 'hits' => 2]], $week['referrers']);
        self::assertSame([['name' => '/wp-login.php', 'hits' => 4]], $week['notFound']);
        self::assertSame(6, $week['notFoundTotal'], 'The folded rest is not ranked, but every missing page counts.');
        self::assertSame(['day' => self::TODAY, 'visitors' => 2, 'pageViews' => 5, 'notFound' => 6], $week['daily'][6]);

        $month = ($this->read())('30d');
        self::assertSame([13, 20], [$month['visitors'], $month['pageViews']], 'The sum of the daily estimates.');
        self::assertSame([['name' => '/en/old', 'hits' => 9], ['name' => '/en', 'hits' => 4], ['name' => '/en/about', 'hits' => 2]], $month['pages']);
        self::assertSame(['2031-02-03', '2031-03-04'], [$month['from'], $month['to']]);
        self::assertSame([4, 6], [$month['daily'][26]['visitors'], $month['daily'][26]['pageViews']], '1 March');
    }

    #[TestWith([false])]
    #[TestWith([true])]
    public function testTheDailyJobFoldsFinishedDaysBeyondTheKeptBucketsAndDeletesPastTheRetention(bool $split): void
    {
        $counts = $this->counts();

        // 100 buckets with two hits and 5 with one hit, on today and on yesterday
        for ($i = 0; $i < InsightsPolicy::BUCKETS_KEPT + 5; ++$i) {
            foreach ([self::TODAY, '2031-03-03'] as $day) {
                for ($hit = 0; $hit < ($i < 5 ? 1 : 2); ++$hit) {
                    $counts->add($day, UsageMetric::Page, \sprintf('/en/p%03d', $i), 500);
                }
            }
        }
        $counts->add('2029-01-01', UsageMetric::Views, UsageMetric::TOTAL, 500);

        $compact = new CompactUsage($counts, self::getContainer()->get(InsightsPolicy::class), new FixedClock(self::TODAY . ' 10:00:00'));

        if ($split) {
            $states = self::getContainer()->get(ModuleStates::class);
            $states->save('statistics', true);
            $modules = self::getContainer()->get(ModuleGate::class);
            self::assertTrue($modules->isActive('statistics'));
            self::assertTrue($modules->allowsJob(CompactUsageTask::class));
            self::assertTrue($modules->allowsJob(PurgeUsageTask::class));
            (new CompactUsageTask($compact, new NullLogger()))();
            self::assertCount(1, $this->rows('2029-01-01', '2029-01-01'));
            self::assertCount(InsightsPolicy::BUCKETS_KEPT + 1, $this->rows('2031-03-03', '2031-03-03'));
            (new PurgeUsageTask($compact, new NullLogger()))();
        } else {
            self::assertSame(['folded' => 5, 'deleted' => 1], $compact());
        }
        $yesterday = array_column($this->rows('2031-03-03', '2031-03-03'), 'hits', 'bucket');
        self::assertCount(InsightsPolicy::BUCKETS_KEPT + 1, $yesterday);
        self::assertSame(5, $yesterday['other'], 'The five smallest buckets are summed, no hit is lost.');
        self::assertCount(InsightsPolicy::BUCKETS_KEPT + 5, $this->rows(self::TODAY, self::TODAY), 'Today is never folded.');
        self::assertSame([], $this->rows('2029-01-01', '2029-01-01'));
        self::assertSame(['folded' => 0, 'deleted' => 0], (new CompactUsage($counts, self::getContainer()->get(InsightsPolicy::class), new FixedClock(self::TODAY . ' 10:00:00')))(), 'A second run changes nothing.');
    }

    /** @return list<array<string, mixed>> the stored rows of the days, as the table holds them */
    private function rows(string $from, string $to): array
    {
        return self::getContainer()->get(Connection::class)->fetchAllAssociative('SELECT day, metric, bucket, hits FROM insights_daily WHERE day >= ? AND day <= ? ORDER BY day, metric, bucket', [$from, $to]);
    }

    private function counts(): UsageCounts
    {
        return self::getContainer()->get(UsageCounts::class);
    }

    private function read(): ReadUsage
    {
        return new ReadUsage($this->counts(), new FixedClock(self::TODAY . ' 10:00:00'), self::getContainer()->get(InsightsPolicy::class), self::getContainer()->get(ModuleSwitches::class));
    }
}
