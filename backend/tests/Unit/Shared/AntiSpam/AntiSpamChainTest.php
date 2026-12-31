<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\AntiSpam;

use App\Core\Shared\Application\AntiSpam\AntiSpamChain;
use App\Core\Shared\Application\AntiSpam\Result;
use App\Core\Shared\Application\AntiSpam\Verdict;
use App\Tests\Support\RecordingCheck;
use App\Tests\Support\Submissions;
use Monolog\Handler\TestHandler;
use Monolog\Level;
use Monolog\Logger;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class AntiSpamChainTest extends TestCase
{
    use Submissions;

    public function testEveryStepRunsInOrderAndAPassIsOkWithoutALogRecord(): void
    {
        $trace = new \ArrayObject();
        $log = new TestHandler();
        $chain = new AntiSpamChain([new RecordingCheck('honeypot', $trace), new RecordingCheck('token', $trace), new RecordingCheck('limits', $trace)], new Logger('abuse', [$log]));

        $verdict = $chain->check(self::submission('s', 1));

        self::assertTrue($verdict->isOk());
        self::assertSame(['honeypot', 'token', 'limits'], $trace->getArrayCopy());
        self::assertSame([RecordingCheck::class, RecordingCheck::class, RecordingCheck::class], $chain->order());
        self::assertSame([], $log->getRecords());
    }

    public function testTheFirstVerdictEndsTheChainAndIsLoggedOnceWithoutValues(): void
    {
        $trace = new \ArrayObject();
        $log = new TestHandler();
        $chain = new AntiSpamChain([new RecordingCheck('honeypot', $trace), new RecordingCheck('token', $trace, Verdict::dropped('too_fast')), new RecordingCheck('limits', $trace, Verdict::rateLimited(10, 'client'))], new Logger('abuse', [$log]));

        $verdict = $chain->check(self::submission('s', 1, client: '203.0.113.77', email: 'canary-chain@example.invalid'));

        self::assertSame(Result::Dropped, $verdict->result);
        self::assertSame(['honeypot', 'token'], $trace->getArrayCopy());
        self::assertCount(1, $log->getRecords());
        self::assertSame(Level::Info, $log->getRecords()[0]->level);
        self::assertSame(['event' => 'contact_submission', 'result' => 'dropped', 'reason' => 'too_fast'], $log->getRecords()[0]->context);
        self::assertStringNotContainsString('canary', $log->getRecords()[0]->message);
    }

    public function testVerdictsCarryRetryAfterAndViolationsForTheEndpoint(): void
    {
        self::assertSame(1, Verdict::rateLimited(-5, 'client')->retryAfter);
        self::assertSame(300, Verdict::budgetExceeded(300, 'intake')->retryAfter);
        self::assertSame([['field' => 'name', 'code' => 'too_short']], Verdict::invalid('validation', [['field' => 'name', 'code' => 'too_short']])->violations);
        self::assertSame('token_expired', Verdict::expired()->reason);
        self::assertFalse(Verdict::spam('links')->isOk());
    }
}
