<?php

declare(strict_types=1);

namespace App\Tests\Unit\Contact;

use App\Core\Contact\Application\ContactImportCursor;
use App\Core\Contact\Application\ContactImportCursors;
use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Application\ImportContactReplies;
use App\Core\Contact\Application\IncomingReplies;
use App\Core\Contact\Application\ReplyReferences;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Contact\Infrastructure\Mail\ContactIncomingMailbox;
use App\Core\Contact\Infrastructure\Mail\MailContactReference;
use App\Core\Contact\Infrastructure\Scheduler\ImportContactRepliesTask;
use App\Core\Mail\Application\AcceptedMailReference;
use App\Core\Mail\Application\AcceptedMailReferenceLookup;
use App\Core\Mail\Application\InboundBatch;
use App\Core\Mail\Application\InboundMessage;
use App\Core\Mail\Application\IncomingMailbox;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Mail\Application\ReadVerifiedInbox;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Infrastructure\Imap\SharedMailServerState;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\MutableClock;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;
use Psr\Log\AbstractLogger;
use Symfony\Component\Cache\Adapter\ArrayAdapter;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;

#[Group('critical')]
final class ImportContactRepliesTest extends TestCase
{
    public function testCorrelationExcludesAssignmentsAndUnrelatedAcceptedMail(): void
    {
        $mail = $this->createMock(AcceptedMailReferenceLookup::class);
        $mail->expects(self::once())->method('byMessageId')
            ->with('<other@example.invalid>', ['contact-operator', 'contact-confirmation', 'contact-reply'])
            ->willReturn(null);

        self::assertNull(new MailContactReference($mail)->byMessageId('<other@example.invalid>'));
    }

    public function testFiftyOrdinaryMessagesOnlyAdvanceTheCursor(): void
    {
        $at = new \DateTimeImmutable();
        $messages = [];

        foreach (range(1, 50) as $uid) {
            $messages[] = new InboundMessage($uid, null, null, ['<unrelated@example.invalid>'], null, [], $at, '', false, 3145728, true);
        }
        $mailbox = self::createStub(IncomingReplies::class);
        $mailbox->method('sourceKey')->willReturn(str_repeat('b', 64));
        $mailbox->method('read')->willReturn(new InboundBatch(str_repeat('b', 64), null, 8, $messages, 50, false, false));
        $references = self::createStub(ReplyReferences::class);
        $references->method('byMessageId')->willReturn(null);
        $transaction = self::createStub(Transaction::class);
        $transaction->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());
        $clock = self::createStub(Clock::class);
        $clock->method('now')->willReturn($at);
        $replies = $this->createMock(ContactReplies::class);
        $replies->expects(self::never())->method('add');
        $cursor = new ImportContactReplies($mailbox, $references, self::createStub(ContactRequests::class), $replies, self::createStub(ContactImportCursors::class), $transaction, $clock, new LockFactory(new InMemoryStore()), self::createStub(\App\Core\Site\Application\MailRoutingReader::class), self::createStub(\App\Core\Contact\Application\ContactStaffDirectory::class))->run();

        self::assertNotNull($cursor);
        self::assertSame([50, 0, 0, 0], [$cursor->lastUid, $cursor->importedCount, $cursor->unmatchedCount, $cursor->failureCount]);
    }

    /**
     * What counts is the failure itself, not that the server is still remembered as silent. Silence never says that older
     * replies are lost; every other failure of their recovery does.
     *
     * @param MailServerNotReached::*|null $reason
     */
    #[TestWith([MailServerNotReached::SILENT, false, true])]
    #[TestWith([MailServerNotReached::NO_TIME_LIMIT, false, false])]
    #[TestWith([MailServerNotReached::STARTTLS_UNSUPPORTED, false, false])]
    #[TestWith([null, false, false])]
    #[TestWith([MailServerNotReached::SILENT, true, true])]
    #[TestWith([null, true, false])]
    public function testOnlyAnUnansweredReadCountsAsSilence(?string $reason, bool $history, bool $silent): void
    {
        $account = MailAccount::create('Mailbox', 'Sender', ['host' => '', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null], ['host' => 'imap.example.test', 'port' => 993, 'encryption' => 'tls', 'username' => 'info@example.test', 'password' => null], new \DateTimeImmutable(), 'admin');
        $account->markVerified('imap');
        $accounts = self::createStub(MailAccounts::class);
        $accounts->method('current')->willReturn($account);
        $clock = new MutableClock();
        $state = new SharedMailServerState(new ArrayAdapter(), $clock);
        $state->silent($account);
        $failure = self::throwException(null === $reason ? new \RuntimeException('IMAP operation failed.') : new MailServerNotReached($reason));
        $server = self::createStub(IncomingMailbox::class);
        $server->method('read')->willReturnOnConsecutiveCalls(...($history ? [new InboundBatch('', null, 7, [], 9, false, false), $failure] : [$failure]));
        $mailbox = new ContactIncomingMailbox(new ReadVerifiedInbox($accounts, $server, $state));
        $key = (string) $mailbox->sourceKey();
        $cursor = new ContactImportCursor($key, 7, 9, 0, 0, 0, $clock->now(), historyUid: 1, historyEnd: 5);
        $cursors = $this->createMock(ContactImportCursors::class);
        $cursors->method('get')->willReturn($cursor);
        $cursors->method('latest')->willReturn($cursor);
        $cursors->expects(self::once())->method('recordFailure')->with($key, $clock->now(), $history && !$silent);
        $transaction = self::createStub(Transaction::class);
        $transaction->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());
        $log = new class() extends AbstractLogger {
            /** @var list<mixed> */
            public array $levels = [];

            public function log(mixed $level, string|\Stringable $message, array $context = []): void
            {
                $this->levels[] = $level;
            }
        };

        new ImportContactRepliesTask(new ImportContactReplies($mailbox, self::createStub(ReplyReferences::class), self::createStub(ContactRequests::class), self::createStub(ContactReplies::class), $cursors, $transaction, $clock, new LockFactory(new InMemoryStore()), self::createStub(\App\Core\Site\Application\MailRoutingReader::class), self::createStub(\App\Core\Contact\Application\ContactStaffDirectory::class)), $mailbox, $log)();

        self::assertSame([$silent ? 'warning' : 'error'], $log->levels);
        self::assertSame('mail_server_silent', $mailbox->serverFault());
    }

    public function testImapStarttlsGivesNoSourceAndNeverAsksTheMailbox(): void
    {
        $account = MailAccount::create('Mailbox', 'Sender', ['host' => '', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null], ['host' => 'imap.example.test', 'port' => 143, 'encryption' => 'starttls', 'username' => 'info@example.test', 'password' => null], new \DateTimeImmutable(), 'admin');
        $account->markVerified('imap');
        $accounts = self::createStub(MailAccounts::class);
        $accounts->method('current')->willReturn($account);
        $clock = new MutableClock();
        $server = $this->createMock(IncomingMailbox::class);
        $server->expects(self::never())->method(self::anything());
        $mailbox = new ContactIncomingMailbox(new ReadVerifiedInbox($accounts, $server, new SharedMailServerState(new ArrayAdapter(), $clock)));
        $transaction = self::createStub(Transaction::class);
        $transaction->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());

        self::assertNull($mailbox->sourceKey());
        self::assertNull(new ImportContactReplies($mailbox, self::createStub(ReplyReferences::class), self::createStub(ContactRequests::class), self::createStub(ContactReplies::class), self::createStub(ContactImportCursors::class), $transaction, $clock, new LockFactory(new InMemoryStore()), self::createStub(\App\Core\Site\Application\MailRoutingReader::class), self::createStub(\App\Core\Contact\Application\ContactStaffDirectory::class))->run());
    }

    #[TestWith([false])]
    #[TestWith([true])]
    public function testOnlyCorrelatedPlainCustomerContentIsImportedWithDirectionAndAttachmentNotice(bool $trashed): void
    {
        $contactId = '019a1000-0000-7000-8000-000000000101';
        $at = new \DateTimeImmutable('2031-03-02 12:00:00+00:00');
        $request = new ContactRequest($contactId, 'Visitor', 'visitor@example.invalid', null, 'Original', 'en', ContactRequestStatus::Read, 'ip', 'content', [], $at);

        if ($trashed) {
            $request->trash();
        }
        $completeBoundaryText = str_repeat('a', 65532) . '€';
        $messages = [
            new InboundMessage(1, '<reply-one@example.invalid>', '<outbound@example.invalid>', [], 'visitor@example.invalid', ['reply@example.invalid'], $at, "Plain answer\n> Original", true, $trashed ? 3145728 : 100),
            new InboundMessage(2, '<reply-two@example.invalid>', '<outbound@example.invalid>', [], 'stranger@example.invalid', ['reply@example.invalid'], $at, 'Wrong sender', false, 100),
            new InboundMessage(3, '<reply-three@example.invalid>', '<unrelated@example.invalid>', [], 'visitor@example.invalid', ['reply@example.invalid'], $at, 'No accepted reference', false, 100),
            new InboundMessage(4, '<reply-four@example.invalid>', '<outbound@example.invalid>', [], 'visitor@example.invalid', ['reply@example.invalid'], $at, '', true, 300000),
            new InboundMessage(5, '<unsupported@example.invalid>', '<outbound@example.invalid>', [], 'visitor@example.invalid', ['reply@example.invalid'], $at, '', false, 65542, true, textState: 'unreadable'),
            new InboundMessage(6, '<complete@example.invalid>', '<outbound@example.invalid>', array_fill(0, 21, '<other@example.invalid>'), 'visitor@example.invalid', ['reply@example.invalid'], $at, $completeBoundaryText, false, 65535),
        ];
        $messages[] = new InboundMessage(7, null, null, [], null, [], $at, 'Only a number', false, 80, subject: 'Re: ' . $contactId);

        foreach (range(8, 50) as $uid) {
            $messages[] = new InboundMessage($uid, null, null, [], null, [], $at, '', false, 3145728, true);
        }
        $mailbox = $this->createMock(IncomingReplies::class);
        $mailbox->method('sourceKey')->willReturn(str_repeat('a', 64));
        $mailbox->expects(self::once())->method('read')->with(null, 0, 50)->willReturn(new InboundBatch(str_repeat('a', 64), null, 42, $messages, 50, false, false));
        $references = self::createStub(ReplyReferences::class);
        $references->method('byMessageId')->willReturnCallback(static fn (string $id): ?AcceptedMailReference => '<outbound@example.invalid>' === $id ? new AcceptedMailReference('contact-confirmation', $contactId, 'visitor@example.invalid', 'visitor', $at, ['reply@example.invalid']) : null);
        $requests = self::createStub(ContactRequests::class);
        $requests->method('getForMutation')->willReturn($request);
        $requests->method('get')->willReturnMap([[$contactId, $request]]);
        $saved = [];
        $replies = $this->createMock(ContactReplies::class);
        $replies->method('inboundExists')->willReturn(false);
        $replies->expects(self::exactly(4))->method('add')->willReturnCallback(static function (ContactReply $reply) use (&$saved): void { $saved[] = $reply; });
        $cursors = $this->createMock(ContactImportCursors::class);
        $cursors->method('latest')->willReturn(null);
        $cursors->expects(self::once())->method('save');
        $transaction = self::createStub(Transaction::class);
        $transaction->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());
        $clock = self::createStub(Clock::class);
        $clock->method('now')->willReturn($at);
        $importer = new ImportContactReplies($mailbox, $references, $requests, $replies, $cursors, $transaction, $clock, new LockFactory(new InMemoryStore()), self::createStub(\App\Core\Site\Application\MailRoutingReader::class), self::createStub(\App\Core\Contact\Application\ContactStaffDirectory::class));

        $cursor = $importer->run();

        self::assertNotNull($cursor);
        self::assertSame([4, $trashed ? 0 : 1, 0, 50], [$cursor->importedCount, $cursor->unmatchedCount, $cursor->failureCount, $cursor->lastUid], 'Unsupported UID5 is visibly stored, while complete UID6 is imported without an endless retry loop.');
        self::assertSame($trashed ? ContactRequestStatus::Trash : ContactRequestStatus::Read, $request->status());

        if ($trashed) {
            $request->restore(new \DateTimeImmutable('2031-03-04 10:00:00+00:00'));
            self::assertSame(ContactRequestStatus::Read, $request->status());
        }
        self::assertCount(4, $saved);
        self::assertSame(!$trashed, $request->replyWarning);
        self::assertTrue($request->unreadReply);
        self::assertSame(['complete', 'complete', 'unreadable', 'complete'], array_column($saved, 'textState'));
        self::assertSame(['incoming', $contactId, 'visitor@example.invalid', "Plain answer\n> Original", true], [$saved[0]->direction, $saved[0]->contactId, $saved[0]->reportedFrom, $saved[0]->message, $saved[0]->attachmentPresent]);
        self::assertSame($completeBoundaryText, $saved[3]->message, 'The entire supported UTF-8 boundary body is retained.');
    }

    #[TestWith(['sender@example.org', false, false])]
    #[TestWith(['REPLY@example.org', false, false])]
    #[TestWith(['team@example.org', false, false])]
    #[TestWith(['inbox@example.org', false, false])]
    #[TestWith(['staff@example.org', false, false])]
    #[TestWith(['other@example.org', true, false])]
    #[TestWith(['other@example.org', false, true])]
    #[TestWith([null, false, true])]
    #[TestWith(['invalid', false, true])]
    #[TestWith(['visitor@example.org', true, false])]
    #[TestWith(['visitor@example.org', false, false])]
    public function testOnlyActionableMismatchesWarn(?string $from, bool $automatic, bool $warn): void
    {
        $at = new \DateTimeImmutable('2031-01-01T10:00:00Z');
        $request = new ContactRequest('id', 'Visitor', 'visitor@example.org', null, 'Original', 'en', ContactRequestStatus::Done, 'ip', 'content', [], $at);
        $key = str_repeat('b', 64);
        $mailbox = self::createStub(IncomingReplies::class);
        $mailbox->method('sourceKey')->willReturn($key);
        $message = new InboundMessage(7, null, '<thread@example.org>', [], $from, ['reply@example.org'], $at, $automatic ? 'Monday' : '', false, 40, textState: $automatic ? 'complete' : 'unreadable', automatic: $automatic);
        $mailbox->method('read')->willReturn(new InboundBatch($key, 'inbox@example.org', 1, [$message], 7, false, false));
        $references = self::createStub(ReplyReferences::class);
        $references->method('byMessageId')->willReturn(new AcceptedMailReference('contact-confirmation', 'id', $request->email, 'visitor', $at, ['reply@example.org']));
        $requests = self::createStub(ContactRequests::class);
        $requests->method('getForMutation')->willReturn($request);
        $replies = $this->createMock(ContactReplies::class);
        $match = $request->email === $from;
        $replies->expects(self::exactly($match ? 1 : 0))->method('add')->willReturnCallback(static function (ContactReply $reply) use ($automatic): void {
            self::assertSame($automatic, $reply->automatic);
            self::assertSame($automatic ? 'complete' : 'unreadable', $reply->textState);
        });
        $cursors = self::createStub(ContactImportCursors::class);
        $cursor = new ContactImportCursor($key, 1, 6, 0, 0, 0, $at, pending: '1:7:2');
        $cursors->method('get')->willReturn($cursor);
        $cursors->method('latest')->willReturn($cursor);
        $transaction = self::createStub(Transaction::class);
        $transaction->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());
        $clock = self::createStub(Clock::class);
        $clock->method('now')->willReturn($at);
        $routing = self::createStub(\App\Core\Site\Application\MailRoutingReader::class);
        $routing->method('__invoke')->willReturn(new \App\Core\Site\Application\OperatorMailRouting(['team@example.org'], [], [], 'sender@example.org', '', 'reply@example.org'));
        $staff = self::createStub(\App\Core\Contact\Application\ContactStaffDirectory::class);
        $staff->method('hasAddress')->willReturnCallback(static fn (string $email): bool => 'staff@example.org' === $email);
        $result = new ImportContactReplies($mailbox, $references, $requests, $replies, $cursors, $transaction, $clock, new LockFactory(new InMemoryStore()), $routing, $staff)->run();
        self::assertSame([7, null, (int) $warn], [$result?->lastUid, $result?->pending, $result?->unmatchedCount]);
        self::assertSame([$warn, $match, ContactRequestStatus::Done], [$request->replyWarning, $request->unreadReply, $request->status()]);
    }

    #[TestWith([null])]
    #[TestWith(['spam'])]
    public function testSpamKeepsAMatchedReplyButDeletionDoesNot(?string $state): void
    {
        $at = new \DateTimeImmutable('2031-03-02 12:00:00+00:00');
        $contactId = '019a1000-0000-7000-8000-000000000102';
        $mailbox = self::createStub(IncomingReplies::class);
        $mailbox->method('sourceKey')->willReturn(str_repeat('b', 64));
        $mailbox->method('read')->willReturn(new InboundBatch(str_repeat('b', 64), null, 8, [new InboundMessage(1, '<in@example.invalid>', '<out@example.invalid>', [], 'visitor@example.invalid', ['reply@example.invalid'], $at, 'Answer', false, 50)], 1, false, false));
        $references = self::createStub(ReplyReferences::class);
        $references->method('byMessageId')->willReturn(new AcceptedMailReference('contact-confirmation', $contactId, 'visitor@example.invalid', 'visitor', $at, ['reply@example.invalid']));
        $requests = self::createStub(ContactRequests::class);
        $requests->method('getForMutation')->willReturn(null === $state ? null : new ContactRequest($contactId, 'Visitor', 'visitor@example.invalid', null, 'Original', 'en', ContactRequestStatus::from($state), 'ip', 'content', [], $at));
        $replies = $this->createMock(ContactReplies::class);
        $replies->expects(self::exactly(null === $state ? 0 : 1))->method('add');
        $cursors = self::createStub(ContactImportCursors::class);
        $transaction = self::createStub(Transaction::class);
        $transaction->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());
        $clock = self::createStub(Clock::class);
        $clock->method('now')->willReturn($at);

        $result = new ImportContactReplies($mailbox, $references, $requests, $replies, $cursors, $transaction, $clock, new LockFactory(new InMemoryStore()), self::createStub(\App\Core\Site\Application\MailRoutingReader::class), self::createStub(\App\Core\Contact\Application\ContactStaffDirectory::class))->run();

        self::assertNotNull($result);
        self::assertSame([null === $state ? 0 : 1, 0], [$result->importedCount, $result->unmatchedCount]);
    }
}
