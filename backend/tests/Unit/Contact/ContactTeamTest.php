<?php

declare(strict_types=1);

namespace App\Tests\Unit\Contact;

use App\Core\Contact\Application\ContactActivities;
use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Application\ContactStaff;
use App\Core\Contact\Application\ContactStaffDirectory;
use App\Core\Contact\Application\ContactTeam;
use App\Core\Contact\Application\ForgetContactStaff;
use App\Core\Contact\Domain\ContactActivity;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\StaffAccessRevoked;
use App\Core\Shared\Application\Transaction;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ContactTeamTest extends TestCase
{
    public function testAnInternalNoteHasARealActorAndAStableRetryWithoutAnyMailPort(): void
    {
        $id = '019a1000-0000-7000-8000-000000000001';
        $contactId = '019a1000-0000-7000-8000-000000000002';
        $actorId = '019a1000-0000-7000-8000-000000000003';
        $at = new \DateTimeImmutable('2031-03-02 12:00:00+00:00');
        $contact = new ContactRequest($contactId, 'Visitor', 'visitor@example.invalid', null, 'Question', 'en', ContactRequestStatus::Read, 'ip', 'content', [], $at);
        $requests = self::createStub(ContactRequests::class);
        $requests->method('getForMutation')->willReturn($contact);
        $activities = $this->createMock(ContactActivities::class);
        $activity = null;
        $activities->expects(self::once())->method('add')->willReturnCallback(static function (ContactActivity $value) use (&$activity): void { $activity = $value; });
        $activities->method('get')->willReturnCallback(static function () use (&$activity): ?ContactActivity { return $activity; });
        $staff = self::createStub(ContactStaffDirectory::class);
        $staff->method('author')->willReturn(new ContactStaff($actorId, 'Sam'));
        $clock = self::createStub(Clock::class);
        $clock->method('now')->willReturn($at);
        $transaction = self::createStub(Transaction::class);
        $transaction->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());
        $team = new ContactTeam($requests, $activities, $staff, $clock, $transaction, self::createStub(\App\Core\Mail\Application\MailHistory::class));

        $first = $team->note($contactId, $id, 'Private canary 7d18', $actorId);
        $retry = $team->note($contactId, $id, 'Private canary 7d18', $actorId);
        self::assertEquals($first, $retry);
        self::assertInstanceOf(ContactActivity::class, $activity);
        self::assertSame(['note', 'Private canary 7d18', null, $actorId, $at], [$activity->kind, $activity->message, $activity->status, $activity->authorId, $activity->createdAt]);
        self::assertSame('Sam', $first->author?->label);
        self::assertSame($at->format(\DATE_ATOM), $first->createdAt);
    }

    public function testAChangedRetryCannotRewriteAnExistingPrivateNote(): void
    {
        $id = '019a1000-0000-7000-8000-000000000001';
        $contactId = '019a1000-0000-7000-8000-000000000002';
        $actorId = '019a1000-0000-7000-8000-000000000003';
        $requests = self::createStub(ContactRequests::class);
        $requests->method('getForMutation')->willReturn(new ContactRequest($contactId, 'Visitor', 'visitor@example.invalid', null, 'Question', 'en', ContactRequestStatus::Read, 'ip', 'content', [], new \DateTimeImmutable()));
        $activities = $this->createMock(ContactActivities::class);
        $activities->method('get')->willReturn(ContactActivity::note($id, $contactId, 'Original', $actorId, new \DateTimeImmutable()));
        $activities->expects(self::never())->method('add');
        $transaction = self::createStub(Transaction::class);
        $transaction->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());
        $team = new ContactTeam($requests, $activities, self::createStub(ContactStaffDirectory::class), self::createStub(Clock::class), $transaction, self::createStub(\App\Core\Mail\Application\MailHistory::class));

        try {
            $team->note($contactId, $id, 'Changed', $actorId);
            self::fail('A changed retry must fail.');
        } catch (Rejected $refusal) {
            self::assertSame(Rejection::VersionConflict, $refusal->reason);
        }
    }

    public function testAccountDeletionClearsEveryReferenceAndOffboardingOnlyUnassigns(): void
    {
        $userId = '019a1000-0000-7000-8000-000000000003';
        $requests = $this->createMock(ContactRequests::class);
        $replies = $this->createMock(ContactReplies::class);
        $activities = $this->createMock(ContactActivities::class);
        $requests->expects(self::exactly(2))->method('unassignStaff')->with($userId);
        $replies->expects(self::once())->method('forgetAuthor')->with($userId);
        $activities->expects(self::once())->method('forgetAuthor')->with($userId);
        $hook = new ForgetContactStaff($requests, $replies, $activities);

        $hook(new StaffAccessRevoked($userId, erased: false));
        $hook(new StaffAccessRevoked($userId, erased: true));
    }
}
