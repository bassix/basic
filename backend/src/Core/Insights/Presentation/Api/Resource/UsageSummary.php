<?php

declare(strict_types=1);

namespace App\Core\Insights\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use App\Core\Insights\Presentation\Api\UsageSummaryState;

/**
 * The read of the usage statistics for the dashboard and the page Statistics (R-34-30, R-34-50): aggregates only.
 *
 * @phpstan-import-type Ranked from \App\Core\Insights\Application\ReadUsage
 * @phpstan-import-type Day from \App\Core\Insights\Application\ReadUsage
 * @phpstan-import-type Previous from \App\Core\Insights\Application\ReadUsage
 * @phpstan-import-type Quiet from \App\Core\Insights\Application\ReadUsage
 */
#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/insights/summary', defaults: ['_action' => 'insights.visitors'], stateless: false, openapi: new Operation(summary: 'Usage statistics for the dashboard and the page Statistics: visitors, page views and missing pages per day, the top pages, referrer hosts and missing pages for `range=7d|30d|90d` (default `7d`). `previous` holds the totals of the full days one range earlier (the counterpart of today is left out) and is null until all of them were counted without a break; `since` is the first counted day, `resumed` the day the module was last switched on again after counted days (null without a pause), `retentionDays` how long days are kept, `quiet` the first day of a silence of three full days or more and the usual page views a day before it. `enabled` is false while the statistics are switched off (nothing is counted). Aggregates only, `visitors` is the sum of the daily estimates.'), provider: UsageSummaryState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class UsageSummary
{
    /**
     * @param list<Day>     $daily
     * @param Ranked        $pages
     * @param Ranked        $referrers
     * @param Ranked        $notFound
     * @param Previous|null $previous
     * @param Quiet|null    $quiet
     */
    public function __construct(
        public string $range,
        public bool $enabled,
        public string $from,
        public string $to,
        public int $visitors,
        public int $pageViews,
        public array $daily,
        public array $pages,
        public array $referrers,
        public array $notFound,
        public int $notFoundTotal,
        public ?string $since,
        public ?string $resumed,
        public int $retentionDays,
        #[ApiProperty(openapiContext: ['type' => ['object', 'null'], 'properties' => [
            'from'      => ['type' => 'string'],
            'to'        => ['type' => 'string'],
            'days'      => ['type' => 'integer'],
            'visitors'  => ['type' => 'integer'],
            'pageViews' => ['type' => 'integer'],
            'notFound'  => ['type' => 'integer'],
        ]])]
        public ?array $previous,
        #[ApiProperty(openapiContext: ['type' => ['object', 'null'], 'properties' => ['since' => ['type' => 'string'], 'average' => ['type' => 'integer']]])]
        public ?array $quiet,
    ) {
    }
}
