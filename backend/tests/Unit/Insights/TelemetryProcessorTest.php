<?php

declare(strict_types=1);

namespace App\Tests\Unit\Insights;

use ApiPlatform\Metadata\Post;
use App\Core\Insights\Application\DailyVisitors;
use App\Core\Insights\Application\RecordUsage;
use App\Core\Insights\Application\UsageCounts;
use App\Core\Insights\Presentation\Api\TelemetryProcessor;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;

/** With Statistics off, every request answers 404 and nothing is counted. */
#[Group('critical')]
final class TelemetryProcessorTest extends TestCase
{
    use \App\Tests\Support\StatisticsModules;

    public function testSwitchedOffEveryRequestAnswers404AndNothingIsCounted(): void
    {
        $counts = $this->createMock(UsageCounts::class);
        $counts->expects(self::never())->method('add');
        $limiter = $this->createMock(RateLimiterFactoryInterface::class);
        $limiter->expects(self::never())->method('create');
        $policy = self::disabledInsights();
        $processor = new TelemetryProcessor(new RecordUsage($policy, $counts, self::createStub(DailyVisitors::class), new FixedClock(), $limiter, $limiter, ['en'], 'https://example.org'), $policy);
        $body = '{"event":"pageview","path":"/en"}';

        foreach ([[], ['HTTP_SEC_GPC' => '1'], ['HTTP_DNT' => '1'], ['CONTENT_TYPE' => 'text/plain'], ['CONTENT_LENGTH' => '99999']] as $server) {
            $request = Request::create('/api/telemetry', 'POST', server: $server + ['CONTENT_TYPE' => 'application/json'], content: $body);

            try {
                $processor->process(null, new Post(), [], ['request' => $request]);
                self::fail('The switched-off endpoint must answer 404.');
            } catch (NotFoundHttpException) {
                $this->addToAssertionCount(1);
            }
        }
    }
}
