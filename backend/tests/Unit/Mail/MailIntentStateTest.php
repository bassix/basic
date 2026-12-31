<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** R-95-51 state machine: claim, accept, reject, the single takeover of an expired claim, and every forbidden transition. */
#[Group('critical')]
final class MailIntentStateTest extends TestCase
{
    private const int TIMEOUT = 600;

    public function testAQueuedIntentIsClaimedAndAcceptedWithoutItsPayload(): void
    {
        $intent = $this->intent();
        self::assertSame(MailIntentStatus::Queued, $intent->status());
        self::assertSame(['request' => ['fields' => ['message' => 'hello']]], $intent->payload());
        self::assertNull($intent->recipientName());

        self::assertTrue($intent->claim('worker-a', $this->at(10), self::TIMEOUT));
        self::assertSame(MailIntentStatus::Sending, $intent->status());
        self::assertSame('worker-a', $intent->claimedBy());
        self::assertEquals($this->at(10), $intent->claimedAt());

        $intent->accept($this->at(12));
        self::assertSame(MailIntentStatus::Accepted, $intent->status());
        self::assertEquals($this->at(12), $intent->acceptedAt());
        self::assertNull($intent->payload(), 'An accepted intent stores no message payload (decision of 2026-10-28).');
        self::assertNull($intent->recipientName());
        self::assertSame(0, $intent->attempts());
    }

    /** #2095: a backup held the mail files. Waiting never brings a mail closer to `failed` or `unknown`, however often it happens. */
    public function testAPostponedIntentWaitsWithoutCountingAnAttempt(): void
    {
        $intent = $this->intent();

        for ($try = 1; $try <= MailIntent::MAX_ATTEMPTS + 1; ++$try) {
            self::assertTrue($intent->claim('worker-a', $this->at($try * self::TIMEOUT * 2), self::TIMEOUT));
            $intent->postpone();
            self::assertSame(MailIntentStatus::Queued, $intent->status());
            self::assertNull($intent->claimedBy());
        }
        self::assertSame([0, 0, null], [$intent->attempts(), $intent->takeovers(), $intent->failureReason()]);
        self::assertNotNull($intent->payload());
        $this->expectException(\DomainException::class);
        $intent->postpone();
    }

    public function testRecordingASubjectBoundsUnicodeWithoutPreparingContent(): void
    {
        $intent = $this->intent();
        $intent->claim('worker-a', $this->at(10), self::TIMEOUT);
        $intent->recordSubject(str_repeat('é', 201));
        self::assertSame(str_repeat('é', 200), $intent->subject());
        self::assertNull($intent->snapshotPath());
        self::assertNull($intent->snapshotSha256());
        $intent->prepare('snapshot', str_repeat('a', 64), str_repeat('b', 64), 10, '<id@example.invalid>', 'Original');

        try {
            $intent->recordSubject('Changed');
            self::fail('Prepared subjects must stay immutable.');
        } catch (\DomainException) {
            self::assertSame('Original', $intent->subject());
        }
        $intent->prepare('snapshot', str_repeat('a', 64), str_repeat('b', 64), 10, '<id@example.invalid>', 'Ignored');
        self::assertSame('Original', $intent->subject());
        $intent->accept($this->at(12));
        $this->expectException(\DomainException::class);
        $intent->recordSubject('Too late');
    }

    public function testAClaimedIntentWhoseRecordRefusesIsCancelledWithoutItsPayload(): void
    {
        $intent = $this->intent();
        $intent->claim('worker-a', $this->at(10), self::TIMEOUT);

        $intent->cancel('invitation_revoked');

        self::assertSame([MailIntentStatus::Cancelled, 'invitation_revoked', null, null], [$intent->status(), $intent->failureReason(), $intent->payload(), $intent->claimedBy()]);
    }

    public function testARejectedAttemptReturnsToTheQueueAndTheThirdRejectionFails(): void
    {
        $intent = $this->intent();

        foreach ([1, 2] as $attempt) {
            self::assertTrue($intent->claim('worker-a', $this->at($attempt), self::TIMEOUT));
            $intent->reject('450 try again later');
            self::assertSame(MailIntentStatus::Queued, $intent->status());
            self::assertSame($attempt, $intent->attempts());
            self::assertNull($intent->claimedBy());
        }
        self::assertTrue($intent->claim('worker-b', $this->at(3), self::TIMEOUT));
        $intent->reject('550 mailbox unavailable');

        self::assertSame(MailIntentStatus::Failed, $intent->status());
        self::assertSame(3, $intent->attempts());
        self::assertSame('550 mailbox unavailable', $intent->failureReason());
        self::assertNotNull($intent->payload(), 'A failed intent keeps its payload for messenger:failed:retry.');
    }

    public function testAnExpiredClaimIsTakenOverOnceAndTheSecondExpiryIsUnknown(): void
    {
        $intent = $this->intent();
        self::assertTrue($intent->claim('worker-a', $this->at(0), self::TIMEOUT));

        try {
            $intent->claim('worker-b', $this->at(self::TIMEOUT - 1), self::TIMEOUT);
            self::fail('A valid claim belongs to another worker.');
        } catch (\DomainException) {
            self::assertSame('worker-a', $intent->claimedBy());
        }

        self::assertTrue($intent->claim('worker-b', $this->at(self::TIMEOUT), self::TIMEOUT), 'Exactly one takeover after the claim timeout.');
        self::assertSame(MailIntentStatus::Sending, $intent->status());
        self::assertSame('worker-b', $intent->claimedBy());
        self::assertSame(1, $intent->takeovers());

        self::assertFalse($intent->claim('worker-c', $this->at(2 * self::TIMEOUT), self::TIMEOUT), 'The second expired claim must not send again.');
        self::assertSame(MailIntentStatus::Unknown, $intent->status());
        self::assertNotNull($intent->failureReason());

        $this->expectException(\DomainException::class);
        $intent->claim('worker-d', $this->at(3 * self::TIMEOUT), self::TIMEOUT);
    }

    public function testAFailedIntentIsRestartedWithAFreshDeliveryPlanAndNothingElseIs(): void
    {
        $intent = $this->intent();

        for ($attempt = 1; $attempt <= MailIntent::MAX_ATTEMPTS; ++$attempt) {
            $intent->claim('worker-a', $this->at($attempt), self::TIMEOUT);
            $intent->reject('550 rejected');
        }
        self::assertSame(MailIntentStatus::Failed, $intent->status());

        $intent->restart();
        self::assertSame(MailIntentStatus::Queued, $intent->status());
        self::assertSame(0, $intent->attempts());
        self::assertSame(0, $intent->takeovers());
        self::assertNull($intent->failureReason());
        self::assertNotNull($intent->payload());
        self::assertTrue($intent->claim('worker-b', $this->at(10), self::TIMEOUT), 'The restarted intent is sent again.');

        $this->expectException(\DomainException::class);
        $intent->restart();
    }

    /** @return iterable<string, array{0: list<string>, 1: string}> */
    public static function forbiddenTransitions(): iterable
    {
        yield 'queued cannot be accepted' => [[], 'accept'];

        yield 'queued cannot be rejected' => [[], 'reject'];

        yield 'accepted cannot be claimed' => [['claim', 'accept'], 'claim'];

        yield 'accepted cannot be accepted again' => [['claim', 'accept'], 'accept'];

        yield 'accepted cannot be rejected' => [['claim', 'accept'], 'reject'];

        yield 'failed cannot be claimed' => [['claim', 'reject', 'claim', 'reject', 'claim', 'reject'], 'claim'];

        yield 'failed cannot be accepted' => [['claim', 'reject', 'claim', 'reject', 'claim', 'reject'], 'accept'];

        yield 'queued cannot be restarted' => [[], 'restart'];

        yield 'accepted cannot be restarted' => [['claim', 'accept'], 'restart'];

        yield 'sending cannot be restarted' => [['claim'], 'restart'];

        yield 'queued cannot be cancelled' => [[], 'cancel'];

        yield 'cancelled cannot be claimed' => [['claim', 'cancel'], 'claim'];

        yield 'cancelled cannot be restarted' => [['claim', 'cancel'], 'restart'];
    }

    /** @param list<string> $path */
    #[DataProvider('forbiddenTransitions')]
    public function testEveryOtherTransitionThrows(array $path, string $transition): void
    {
        $intent = $this->intent();
        $step = 0;

        foreach ($path as $method) {
            $this->apply($intent, $method, ++$step);
        }

        $this->expectException(\DomainException::class);
        $this->apply($intent, $transition, ++$step);
    }

    private function apply(MailIntent $intent, string $method, int $step): void
    {
        match ($method) {
            'claim'   => $intent->claim('worker-' . $step, $this->at($step), self::TIMEOUT),
            'accept'  => $intent->accept($this->at($step)),
            'reject'  => $intent->reject('rejected at step ' . $step),
            'restart' => $intent->restart(),
            'cancel'  => $intent->cancel('cancelled at step ' . $step),
            default   => throw new \InvalidArgumentException($method),
        };
    }

    private function intent(): MailIntent
    {
        return MailIntent::queue('contact-operator', 'rec-1', 'operator', 'office@example.com', ['request' => ['fields' => ['message' => 'hello']]], $this->at(0));
    }

    private function at(int $seconds): \DateTimeImmutable
    {
        return new \DateTimeImmutable('2031-03-04 10:00:00', new \DateTimeZone('UTC'))->modify(\sprintf('%+d seconds', $seconds));
    }
}
