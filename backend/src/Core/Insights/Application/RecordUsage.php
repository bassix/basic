<?php

declare(strict_types=1);

namespace App\Core\Insights\Application;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\Target;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;

/**
 * The collection step of `POST /api/telemetry` (R-34-03, R-34-05): switch, limits, schema, bots, then the counters.
 * The cheap refusals come first and every request that reaches the limits spends them. A visit is counted as a
 * visitor once per day and pseudonym ({@see DailyVisitors}); the address, the User-Agent and the pseudonym are
 * not written anywhere that outlives the day. A missing page counts only as a 404, never as a page view.
 */
final readonly class RecordUsage
{
    /** @param list<string> $locales */
    public function __construct(
        private InsightsPolicy $policy,
        private UsageCounts $counts,
        private DailyVisitors $visitors,
        private Clock $clock,
        #[Target('insights_client')]
        private RateLimiterFactoryInterface $clientLimiter,
        #[Target('insights_global')]
        private RateLimiterFactoryInterface $globalLimiter,
        #[Autowire('%app.locales%')]
        private array $locales,
        #[Autowire(env: 'APP_PUBLIC_BASE_URL')]
        private string $publicBaseUrl,
    ) {
    }

    /**
     * @param array<array-key, mixed> $payload
     *
     * @throws InsightsDisabled
     * @throws Rejected         `rate_limited` or `validation`
     */
    public function __invoke(string $client, string $userAgent, array $payload): void
    {
        if (!$this->policy->enabled()) {
            throw new InsightsDisabled();
        }
        $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));

        // the site budget first: once it is used up, a client never writes a limiter file of its own
        foreach ([$this->globalLimiter->create('all'), $this->clientLimiter->create($this->visitors->pseudonym($client, 'limit', $now))] as $limiter) {
            $limit = $limiter->consume();

            if (!$limit->isAccepted()) {
                throw new Rejected(Rejection::RateLimited, max(1, $limit->getRetryAfter()->getTimestamp() - $now->getTimestamp()));
            }
        }
        $hit = UsageHit::fromPayload($payload, $this->locales, (string) parse_url($this->publicBaseUrl, \PHP_URL_HOST));
        $class = UserAgentClass::of($userAgent);

        if ('bot' === $class) {
            return;
        }
        $day = $now->format('Y-m-d');
        $cap = InsightsPolicy::BUCKETS_PER_DAY;

        if (UsageHit::NOT_FOUND === $hit->kind) {
            $this->counts->add($day, UsageMetric::NotFound, $hit->path, $cap);

            return;
        }
        $this->counts->add($day, UsageMetric::Views, UsageMetric::TOTAL, $cap);
        $this->counts->add($day, UsageMetric::Page, $hit->path, $cap);

        if (null !== $hit->referrer) {
            $this->counts->add($day, UsageMetric::Referrer, $hit->referrer, $cap);
        }

        if ($this->visitors->firstToday($this->visitors->pseudonym($client, 'visitor|' . $class, $now), $now)) {
            $this->counts->add($day, UsageMetric::Visitors, UsageMetric::TOTAL, $cap);
        }
    }
}
