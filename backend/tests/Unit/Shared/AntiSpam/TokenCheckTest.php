<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\AntiSpam;

use App\Core\Shared\Application\AntiSpam\Result;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\AntiSpam\TokenCheck;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Infrastructure\SecureNonceSource;
use App\Tests\Support\FixedClock;
use App\Tests\Support\Submissions;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class TokenCheckTest extends TestCase
{
    use Submissions;

    private const string SECRET = 'unit-test-secret-0123456789';

    private const string NOW = '2031-03-04 10:00:00';

    public function testAValidTokenOlderThanTheMinimumTimePasses(): void
    {
        self::assertNull($this->check()->check(self::submission(self::SECRET, $this->now())));
    }

    #[\PHPUnit\Framework\Attributes\TestWith(['contact'])]
    #[\PHPUnit\Framework\Attributes\TestWith(['comment'])]
    public function testTheMinimumTimeIsThreeWholeSecondsAgainstTs0(string $form): void
    {
        $tooFast = $this->check()->check(self::submission(self::SECRET, $this->now(), ts0: $this->now() - 2, form: $form));
        self::assertSame(Result::Dropped, $tooFast?->result);
        self::assertSame('too_fast', $tooFast->reason);

        self::assertNull($this->check()->check(self::submission(self::SECRET, $this->now(), ts0: $this->now() - 3, form: $form)));
        $immediate = self::submission(self::SECRET, $this->now(), ts0: $this->now(), form: $form);
        self::assertSame(Result::Dropped, $this->check()->check($immediate)?->result);
    }

    public function testTheSignInFormsHaveNoMinimumTimeButContactKeepsIt(): void
    {
        $now = $this->now();

        foreach (['login', 'forgot', 'reset', 'invite'] as $form) {
            self::assertNull($this->check()->check(self::submission(self::SECRET, $now, ts0: $now, form: $form)), $form);
        }

        self::assertSame(Result::Dropped, $this->check()->check(self::submission(self::SECRET, $now, ts0: $now))?->result);
        self::assertSame(Result::Dropped, $this->check()->check(self::submission(self::SECRET, $now, ts0: $now - 2))?->result);
    }

    public function testARefreshedTokenKeepsTs0SoTheMinimumTimeIsNotAppliedAgain(): void
    {
        // Refreshed one second ago, first issued an hour ago: the age of the form counts, not the age of the token.
        self::assertNull($this->check()->check(self::submission(self::SECRET, $this->now(), ts0: $this->now() - 3600, ts: $this->now() - 1)));
    }

    public function testAMissingOrForgedOrForeignTokenIsInvalid(): void
    {
        $now = $this->now();
        $forged = new FormToken($now - 60, $now - 60, str_repeat('a', 32), str_repeat('0', 64));
        $otherSecret = self::token('another-secret-0123456789', $now - 60, $now - 60);
        $otherPurpose = self::token(self::SECRET, $now - 60, $now - 60, 'comment');
        $future = self::token(self::SECRET, $now + 6, $now + 6);
        $ts0AfterTs = self::token(self::SECRET, $now - 10, $now - 20);

        foreach ([null, $forged, $otherSecret, $otherPurpose, $future, $ts0AfterTs] as $token) {
            $verdict = $this->check()->check(new Submission('contact', '203.0.113.9', 'v@example.org', '', $token, []));
            self::assertSame(Result::Invalid, $verdict?->result);
            self::assertSame('token_invalid', $verdict->reason);
        }

        $unsupported = $this->check()->check(self::submission(self::SECRET, $now, form: 'unknown'));
        self::assertSame(Result::Invalid, $unsupported?->result);
        self::assertSame('unsupported_form', $unsupported->reason);
    }

    public function testATokenOlderThanTwoHoursIsExpiredAndASmallSkewIsTolerated(): void
    {
        $now = $this->now();

        self::assertNull($this->check()->check(self::submission(self::SECRET, $now, ts0: $now - 7200)));
        self::assertNull($this->check()->check(self::submission(self::SECRET, $now, ts0: $now - 7200, ts: $now + 5)));
        $expired = $this->check()->check(self::submission(self::SECRET, $now, ts0: $now - 7201));
        self::assertSame(Result::Expired, $expired?->result);
        self::assertSame('token_expired', $expired->reason);
    }

    private function check(): TokenCheck
    {
        return new TokenCheck(new FormTokens(new FixedClock(self::NOW), new SecureNonceSource(), self::SECRET), new FixedClock(self::NOW));
    }

    private function now(): int
    {
        return new FixedClock(self::NOW)->now()->getTimestamp();
    }
}
