<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\AntiSpam;

use App\Core\Shared\Application\AntiSpam\HoneypotCheck;
use App\Core\Shared\Application\AntiSpam\Result;
use App\Tests\Support\Submissions;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class HoneypotCheckTest extends TestCase
{
    use Submissions;

    public function testAnEmptyHoneypotPassesAndAnyContentDropsTheSubmission(): void
    {
        $check = new HoneypotCheck();

        self::assertNull($check->check(self::submission('s', 1_000_000)));

        foreach (['x', ' ', 'http://spam.example', '0'] as $filled) {
            $verdict = $check->check(self::submission('s', 1_000_000, honeypot: $filled));
            self::assertSame(Result::Dropped, $verdict?->result);
            self::assertSame('honeypot', $verdict->reason);
        }
    }
}
