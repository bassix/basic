<?php

declare(strict_types=1);

namespace App\Tests\Unit\Contact;

use App\Core\Contact\Application\ContactActivities;
use App\Core\Contact\Application\ContactAssignmentNotice;
use App\Core\Contact\Application\ContactAttachments;
use App\Core\Contact\Application\ContactInbox;
use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Application\ContactStaff;
use App\Core\Contact\Application\ContactStaffDirectory;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ContactAssignmentRaceTest extends TestCase
{
    public function testAnAssigneeRevokedWhileWaitingForTheLockGetsNeitherAssignmentNorMail(): void
    {
        $assignee = '019a1000-0000-7000-8000-000000000002';
        $request = new ContactRequest('019a1000-0000-7000-8000-000000000001', 'Visitor', 'visitor@example.invalid', null, 'Question', 'en', ContactRequestStatus::Read, 'ip', 'content', [], new \DateTimeImmutable());
        $requests = $this->createMock(ContactRequests::class);
        $requests->method('getForMutation')->willReturn($request);
        $requests->expects(self::never())->method('save');
        // The first check passes; the account is revoked before the locked re-check.
        $staff = self::createStub(ContactStaffDirectory::class);
        $staff->method('findEligible')->willReturnOnConsecutiveCalls(new ContactStaff($assignee, 'Sam'), null);
        $notice = $this->createMock(ContactAssignmentNotice::class);
        $notice->method('within')->willReturnCallback(static fn (\Closure $work, ?string $id = null): mixed => $work());
        $notice->expects(self::never())->method('queue');
        $inbox = new ContactInbox($requests, $staff, self::createStub(ContactActivities::class), self::createStub(Transaction::class), self::createStub(Clock::class), self::createStub(ContactAttachments::class), $notice, new \Psr\Log\NullLogger(), self::createStub(ContactReplies::class));

        try {
            $inbox->assign($request->id, $assignee);
            self::fail('A revoked assignee must be refused.');
        } catch (Rejected $refusal) {
            self::assertSame(Rejection::Validation, $refusal->reason);
        }
        self::assertNull($request->assigneeId);
    }
}
