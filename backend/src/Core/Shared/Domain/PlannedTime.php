<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** When something planned for a time counts as missed (#3055). The schedule looks once a minute, and a restart takes a few. */
final class PlannedTime
{
    private const string GRACE = '-5 minutes';

    /** Everything planned for this time or before should have happened by now. */
    public static function missedBefore(\DateTimeImmutable $now): \DateTimeImmutable
    {
        return $now->modify(self::GRACE);
    }

    public static function missed(?\DateTimeImmutable $planned, \DateTimeImmutable $now): bool
    {
        return $planned instanceof \DateTimeImmutable && $planned <= self::missedBefore($now);
    }
}
