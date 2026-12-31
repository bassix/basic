<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\AntiSpam\IntakeCounter;

/** The intake counter of the probe kernel: the test sets the number of accepted submissions in the window. */
final class ProbeIntakeCounter implements IntakeCounter
{
    public static int $accepted = 0;

    public function acceptedSince(\DateTimeImmutable $since): int
    {
        return self::$accepted;
    }
}
