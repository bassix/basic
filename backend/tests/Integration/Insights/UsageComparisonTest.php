<?php

declare(strict_types=1);

namespace App\Tests\Integration\Insights;

use App\Core\Insights\Application\InsightsPolicy;
use App\Core\Insights\Application\ReadUsage;
use App\Core\Insights\Application\UsageCounts;
use App\Core\Insights\Application\UsageMetric;
use App\Core\Shared\Application\ModuleSwitches;
use App\Core\Shared\Infrastructure\Persistence\DoctrineModuleStates;
use App\Tests\Support\FixedClock;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** What the read says beside the range itself: the period before, the first counted day and a silence (issue 2615). Today is 2031-03-04. */
final class UsageComparisonTest extends KernelTestCase
{
    public function testThePeriodBeforeSumsTheFullDaysOneRangeEarlierWithoutTheCounterpartOfToday(): void
    {
        $this->day('2031-02-18', views: 100, visitors: 50);
        $this->day('2031-02-19', views: 10, visitors: 4, notFound: 1);
        $this->day('2031-02-24', views: 20, visitors: 6, notFound: 2);
        $this->day('2031-02-25', views: 300, visitors: 90, notFound: 70);
        $this->day('2031-02-26', views: 40, visitors: 15);

        $week = ($this->read())('7d');

        self::assertSame(['from' => '2031-02-19', 'to' => '2031-02-24', 'days' => 6, 'visitors' => 10, 'pageViews' => 30, 'notFound' => 3], $week['previous']);
        self::assertSame(['2031-02-26', 40, '2031-02-18'], [$week['from'], $week['pageViews'], $week['since']]);
        self::assertNull(($this->read())('30d')['previous'], 'Counting began inside the 30 days before.');
    }

    #[TestWith(['7d', '2031-02-19', '2031-02-20'])]
    #[TestWith(['30d', '2031-01-04', '2031-01-05'])]
    #[TestWith(['90d', '2030-09-06', '2030-09-07'])]
    public function testAComparisonStartsWithTheFirstDayThatWasCountedCompletely(string $range, string $counted, string $tooLate): void
    {
        $this->day($tooLate, views: 1);
        self::assertNull(($this->read())($range)['previous']);

        $this->day($counted, views: 1);
        $previous = ($this->read())($range)['previous'];
        self::assertNotNull($previous);
        self::assertSame([$counted, ReadUsage::RANGES[$range] - 1, 2], [$previous['from'], $previous['days'], $previous['pageViews']]);
    }

    public function testNinetyDaysHoldEveryDayAndTheTenLargestBucketsOfAllOfThem(): void
    {
        for ($i = 0; $i < 12; ++$i) {
            $this->insert('2030-12-05', UsageMetric::Page, \sprintf('/en/p%02d', $i), 20 - $i);
            $this->insert('2031-03-04', UsageMetric::Page, \sprintf('/en/p%02d', $i), 11 === $i ? 30 : 1);
        }
        $this->insert('2030-12-04', UsageMetric::Page, '/en/before', 900);

        $quarter = ($this->read())('90d');

        self::assertCount(90, $quarter['daily']);
        self::assertSame(['2030-12-05', '2031-03-04'], [$quarter['daily'][0]['day'], $quarter['daily'][89]['day']]);
        self::assertCount(ReadUsage::TOP, $quarter['pages']);
        self::assertSame([['name' => '/en/p11', 'hits' => 39], ['name' => '/en/p00', 'hits' => 21]], \array_slice($quarter['pages'], 0, 2));
    }

    public function testAWebsiteWithoutAnyVisitHasNoFirstDayNoComparisonAndNoSilence(): void
    {
        $month = ($this->read())('30d');

        self::assertSame([null, null, null, 0, 0], [$month['since'], $month['previous'], $month['quiet'], $month['pageViews'], $month['notFoundTotal']]);
        self::assertSame(400, $month['retentionDays']);
    }

    /** @param array{since: string, average: int}|null $expected */
    #[TestWith(['2031-02-28', 12, ['since' => '2031-03-01', 'average' => 12]])]
    #[TestWith(['2031-03-01', 12, null], 'only two full days')]
    #[TestWith(['2031-02-28', 4, null], 'a website this quiet has silent days')]
    #[TestWith(['2030-12-31', 12, ['since' => '2031-01-01', 'average' => 12]], 'longer than the range')]
    public function testASilenceIsNamedAfterThreeFullDaysIfTheWebsiteWasVisitedBefore(string $lastDay, int $views, ?array $expected): void
    {
        for ($back = 0; $back < 40; ++$back) {
            $this->day(new \DateTimeImmutable($lastDay)->modify(\sprintf('-%d days', $back))->format('Y-m-d'), views: $back < 30 ? $views : 500);
        }

        foreach (array_keys(ReadUsage::RANGES) as $range) {
            self::assertSame($expected, ($this->read())($range)['quiet'], $range);
        }
    }

    public function testAMissingPageIsNoSignThatTheWebsiteCounts(): void
    {
        $this->day('2031-02-27', views: 30);
        $this->day('2031-02-28', views: 11);
        $this->day('2031-03-03', notFound: 1);

        self::assertSame(['since' => '2031-03-01', 'average' => 21], ($this->read())('7d')['quiet']);
    }

    /** Ten page views every day the module was on; the days off have no row and would read as days without a visit. */
    #[TestWith(['2031-01-06', '2031-01-26'], 'the period before holds the pause, so today would look like three times as much')]
    #[TestWith(['2031-02-10', '2031-02-13'], 'the current range holds the pause, so it would look like a loss')]
    public function testAComparisonNeedsAPeriodWithoutAPauseOfTheModule(string $off, string $on): void
    {
        for ($day = new \DateTimeImmutable('2030-12-01'); $day->format('Y-m-d') < '2031-03-04'; $day = $day->modify('+1 day')) {
            if ($day->format('Y-m-d') < $off || $day->format('Y-m-d') >= $on) {
                $this->day($day->format('Y-m-d'), views: 10);
            }
        }
        self::assertNotNull(($this->read())('30d')['previous'], 'Without a known switch every day counts.');
        $this->switch(false, $off);
        $this->switch(true, $on);

        $month = ($this->read())('30d');
        self::assertSame(['2030-12-01', $on, null], [$month['since'], $month['resumed'], $month['previous']]);
        self::assertSame(60, ($this->read())('7d')['previous']['pageViews'] ?? null, 'The week before lies after the pause.');
    }

    public function testDaysWithTheModuleOffAreNoSilence(): void
    {
        for ($back = 6; $back < 30; ++$back) {
            $this->day(new \DateTimeImmutable('2031-03-04')->modify(\sprintf('-%d days', $back))->format('Y-m-d'), views: 20);
        }
        self::assertSame('2031-02-27', ($this->read())('7d')['quiet']['since'] ?? null);
        $this->switch(false, '2031-02-26');
        $this->switch(true, '2031-03-03');

        self::assertNull(($this->read())('7d')['quiet']);
    }

    private function switch(bool $active, string $day): void
    {
        new DoctrineModuleStates(self::getContainer()->get(Connection::class), new FixedClock($day . ' 09:00:00'), ['statistics' => ['default' => true]])->save('statistics', $active);
    }

    private function day(string $day, int $views = 0, int $visitors = 0, int $notFound = 0): void
    {
        foreach ([[UsageMetric::Views, UsageMetric::TOTAL, $views], [UsageMetric::Visitors, UsageMetric::TOTAL, $visitors], [UsageMetric::NotFound, '/missing', $notFound]] as [$metric, $bucket, $hits]) {
            if ($hits > 0) {
                $this->insert($day, $metric, $bucket, $hits);
            }
        }
    }

    private function insert(string $day, UsageMetric $metric, string $bucket, int $hits): void
    {
        self::getContainer()->get(Connection::class)->insert('insights_daily', ['day' => $day, 'metric' => $metric->value, 'bucket' => $bucket, 'hits' => $hits]);
    }

    private function read(): ReadUsage
    {
        return new ReadUsage(self::getContainer()->get(UsageCounts::class), new FixedClock('2031-03-04 10:00:00'), self::getContainer()->get(InsightsPolicy::class), self::getContainer()->get(ModuleSwitches::class));
    }
}
