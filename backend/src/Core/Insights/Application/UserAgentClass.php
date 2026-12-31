<?php

declare(strict_types=1);

namespace App\Core\Insights\Application;

/**
 * Reduces a User-Agent header to `bot`, `mobile` or `desktop` (R-34-02). The header itself is looked at once and never
 * stored, hashed or logged; a request without one is treated as a bot.
 */
final readonly class UserAgentClass
{
    private const string BOT = '~bot|crawl|spider|slurp|headless|lighthouse|preview|monitor|uptime|curl/|wget/|python|java/|go-http|httpclient|scrapy|facebookexternalhit~i';

    public static function of(string $userAgent): string
    {
        $userAgent = substr($userAgent, 0, 512);

        return match (true) {
            '' === trim($userAgent) || 1 === preg_match(self::BOT, $userAgent) => 'bot',
            1 === preg_match('~mobi|android|iphone|ipad|ipod~i', $userAgent)   => 'mobile',
            default                                                            => 'desktop',
        };
    }
}
