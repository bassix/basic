<?php

declare(strict_types=1);

namespace App\Core\Insights\Application;

/**
 * The counters of `insights_daily`. `Visitors` and `Views` have the single bucket {@see self::TOTAL}; the other metrics
 * are ranked by bucket (a route path, a referrer host name) and fold their long tail into {@see self::OTHER}.
 */
enum UsageMetric: string
{
    case Visitors = 'visitors';
    case Views = 'views';
    case Page = 'page';
    case Referrer = 'referrer';
    case NotFound = 'notfound';

    public const string TOTAL = 'all';

    public const string OTHER = 'other';

    public function ranked(): bool
    {
        return match ($this) {
            self::Page, self::Referrer, self::NotFound => true,
            default                                    => false,
        };
    }
}
