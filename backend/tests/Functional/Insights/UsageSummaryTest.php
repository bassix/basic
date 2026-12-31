<?php

declare(strict_types=1);

namespace App\Tests\Functional\Insights;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Insights\Application\UsageCounts;
use App\Core\Insights\Application\UsageMetric;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;

/** `GET /api/admin/insights/summary`: the dashboard read for `insights.visitors` (Admin, Editorial) and nobody else (R-34-31). */
#[Group('critical')]
final class UsageSummaryTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testAdminAndEditorialReadTheAggregatesNoStore(): void
    {
        $counts = self::getContainer()->get(UsageCounts::class);
        $counts->add('2031-03-04', UsageMetric::Visitors, UsageMetric::TOTAL, 500);
        $counts->add('2031-03-04', UsageMetric::Views, UsageMetric::TOTAL, 500);
        $counts->add('2031-03-04', UsageMetric::Page, '/en', 500);

        foreach ([Profile::Admin, Profile::Editorial] as $profile) {
            $response = $this->client($profile)->request('GET', '/api/admin/insights/summary?range=30d');
            $summary = $response->toArray();

            self::assertResponseStatusCodeSame(200);
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
            self::assertSame(['range', 'enabled', 'from', 'to', 'visitors', 'pageViews', 'daily', 'pages', 'referrers', 'notFound', 'notFoundTotal', 'since', 'resumed', 'retentionDays', 'previous', 'quiet'], array_keys($summary));
            self::assertSame(['30d', '2031-02-03', '2031-03-04', 1, 1], [$summary['range'], $summary['from'], $summary['to'], $summary['visitors'], $summary['pageViews']]);
            self::assertCount(30, $summary['daily']);
            self::assertSame([['name' => '/en', 'hits' => 1]], $summary['pages']);
            self::assertSame(['2031-03-04', null, 400, null, null], [$summary['since'], $summary['resumed'], $summary['retentionDays'], $summary['previous'], $summary['quiet']]);
        }
        self::assertCount(90, $this->client(Profile::Admin)->request('GET', '/api/admin/insights/summary?range=90d')->toArray()['daily']);
        self::assertSame('7d', $this->client(Profile::Admin)->request('GET', '/api/admin/insights/summary')->toArray()['range']);
    }

    public function testEditorialRankingsHideEvenUnmigratedNewsletterBuckets(): void
    {
        $counts = self::getContainer()->get(UsageCounts::class);
        $link = '/de/newsletter/preferences/' . str_repeat('ab', 16) . '.abcdefab.' . str_repeat('cd', 16);

        foreach ([UsageMetric::Page, UsageMetric::NotFound] as $metric) {
            $counts->add('2031-03-04', $metric, $link, 500);
        }

        $summary = $this->client(Profile::Editorial)->request('GET', '/api/admin/insights/summary')->toArray();
        $clean = [['name' => '/de/newsletter/preferences', 'hits' => 1]];
        self::assertSame($clean, $summary['pages']);
        self::assertSame($clean, $summary['notFound']);
    }

    public function testCleanAndLegacyBucketsCompeteAsOneBeforeTheTopTenCut(): void
    {
        $counts = self::getContainer()->get(UsageCounts::class);
        $path = '/en/newsletter/confirm';

        foreach ([UsageMetric::Page, UsageMetric::NotFound] as $metric) {
            foreach (range(0, 9) as $index) {
                $counts->add('2031-03-04', $metric, '/en/article/' . $index, 500);
                $counts->add('2031-03-04', $metric, '/en/article/' . $index, 500);
            }

            foreach (['', '/abcdefghijklmnopqrstuv', '/bcdefghijklmnopqrstuvw'] as $suffix) {
                $counts->add('2031-03-04', $metric, $path . $suffix, 500);
            }
        }

        $summary = $this->client(Profile::Editorial)->request('GET', '/api/admin/insights/summary')->toArray();

        foreach (['pages', 'notFound'] as $ranking) {
            self::assertCount(10, $summary[$ranking]);
            self::assertSame(['name' => $path, 'hits' => 3], $summary[$ranking][0]);
            self::assertSame(['name' => '/en/article/8', 'hits' => 2], $summary[$ranking][9]);
        }
    }

    public function testOtherProfilesAndAnonymousVisitorsGetNoDataAndAnUnknownRangeIs422(): void
    {
        foreach ([[Profile::Contact, 403], [null, 401]] as [$profile, $status]) {
            $response = $this->client($profile)->request('GET', '/api/admin/insights/summary');
            self::assertSame($status, $response->getStatusCode());
            self::assertArrayNotHasKey('daily', $response->toArray(false));
        }
        $response = $this->client(Profile::Admin)->request('GET', '/api/admin/insights/summary?range=1y');
        self::assertSame(422, $response->getStatusCode());
    }

    private function client(?Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($profile instanceof Profile) {
            self::signInAs($client, self::staff(uniqid('insights-', true) . '@example.org', profiles: [$profile]));
        }

        return $client;
    }
}
