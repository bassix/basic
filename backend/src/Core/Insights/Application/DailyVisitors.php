<?php

declare(strict_types=1);

namespace App\Core\Insights\Application;

/**
 * Daily pseudonyms (R-34-02): `HMAC-SHA256(daily salt, truncated address | purpose)`. The salt and every value derived
 * from it live in a cache pool only (never in the database, a queue, a log or a backup), the salt is renewed at
 * 00:00 UTC, so a pseudonym cannot be linked across days. A cache that is cleared may count a visitor twice that day.
 */
interface DailyVisitors
{
    /** The pseudonym of a client for one purpose (`visitor|desktop`, `limit`); the address is truncated first (IPv4 /24, IPv6 /48). */
    public function pseudonym(string $client, string $purpose, \DateTimeImmutable $now): string;

    /** True exactly once per pseudonym and day. */
    public function firstToday(string $pseudonym, \DateTimeImmutable $now): bool;
}
