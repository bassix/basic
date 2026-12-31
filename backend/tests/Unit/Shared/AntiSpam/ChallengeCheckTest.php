<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\AntiSpam;

use App\Core\Shared\Application\AntiSpam\ChallengeCheck;
use App\Core\Shared\Application\AntiSpam\Result;
use App\Core\Shared\Infrastructure\AntiSpam\NullChallengeVerifier;
use App\Tests\Support\FixedAntiSpamSettings;
use App\Tests\Support\RecordingChallengeVerifier;
use App\Tests\Support\Submissions;
use Monolog\Handler\TestHandler;
use Monolog\Logger;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ChallengeCheckTest extends TestCase
{
    use Submissions;

    public function testWithTheChallengeOffNoFieldIsNeededAndTheVerifierIsNeverAsked(): void
    {
        $verifier = $this->verifier(false);

        self::assertNull(new ChallengeCheck($verifier, new FixedAntiSpamSettings('off'))->check(self::submission('s', 1)));
        self::assertSame(0, $verifier->calls);
    }

    public function testWithTheChallengeOnTheVerifierDecidesForTheGuardedForms(): void
    {
        $failing = $this->verifier(false);
        $passing = $this->verifier(true);

        $verdict = new ChallengeCheck($failing, new FixedAntiSpamSettings('contact'))->check(self::submission('s', 1, challenge: 'solution'));
        self::assertSame(Result::Invalid, $verdict?->result);
        self::assertSame('challenge', $verdict->reason);
        self::assertSame('solution', $failing->solution);
        self::assertNull(new ChallengeCheck($passing, new FixedAntiSpamSettings('contact'))->check(self::submission('s', 1)));
        // `contact` guards only that form; `all` guards every form.
        self::assertNull(new ChallengeCheck($failing, new FixedAntiSpamSettings('contact'))->check(self::submission('s', 1, form: 'comment')));
        self::assertSame(Result::Invalid, new ChallengeCheck($failing, new FixedAntiSpamSettings('all'))->check(self::submission('s', 1, form: 'comment'))?->result);
    }

    public function testTheNullAdapterAdmitsEverySubmissionWithAWarning(): void
    {
        $log = new TestHandler();

        self::assertTrue(new NullChallengeVerifier(new Logger('abuse', [$log]))->verify(null));
        self::assertCount(1, $log->getRecords());
        self::assertSame(['event' => 'challenge', 'result' => 'not_installed'], $log->getRecords()[0]->context);
    }

    private function verifier(bool $answer): RecordingChallengeVerifier
    {
        return new RecordingChallengeVerifier($answer);
    }
}
