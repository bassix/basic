<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Identity\Application\PasswordResetRequests;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\PasswordResetRequest;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Application\ArchiveMailIntent;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\RetryMailArchive;
use App\Core\Mail\Application\SentMailbox;
use App\Core\Mail\Application\SentMailboxFolders;
use App\Core\Mail\Application\SentMailboxResult;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Infrastructure\Messenger\ArchiveMailIntentHandler;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * Sent filing after SMTP acceptance (#1669), with a scripted IMAP mailbox: the running-sink journey is
 * frontend/e2e/native/admin.spec.ts (A15), in the full CI tier only.
 */
#[Group('critical')]
final class SentCopyFilingTest extends KernelTestCase
{
    use StaffAccounts;

    public function testAnInterruptedLookupStaysUnknownUntilARetryFilesOneCopyWithoutAnotherSubmission(): void
    {
        $container = self::getContainer();
        $mailbox = $this->mailbox([new SentMailboxResult('uncertain'), new SentMailboxResult('absent')]);
        $container->set(SentMailbox::class, $mailbox);
        MailWorker::settings($container);
        $message = MailWorker::queue($container, 'desk@example.invalid', 'admin-test', ['message' => 'Synthetic filing journey.'], null, occasion: 'mail-account-test', copy: $this->explicitImapCopy());
        $server = new RecordingTransport();

        try {
            MailWorker::handler($container, $server)($message);
            self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $message)->status());
            self::assertSame(['pending', 1], [$this->archive($message->intentId), $this->queuedFilings()]);

            // The sink is gone after SMTP acceptance: the lookup cannot prove absence, so nothing is appended.
            $container->get(ArchiveMailIntentHandler::class)(new ArchiveMailIntent($message->intentId));
            self::assertSame(['unknown', 'sent_search_uncertain'], [$this->archive($message->intentId), $this->connection()->fetchOne('SELECT failure_reason FROM mail_archive WHERE id = ?', [$message->intentId])]);

            // "Save the copy again" checks the folder and queues the same archive; it never queues SMTP.
            $container->get(RetryMailArchive::class)->retry($message->intentId);
            self::assertSame(['pending', 2], [$this->archive($message->intentId), $this->queuedFilings()]);
            $container->get(ArchiveMailIntentHandler::class)(new ArchiveMailIntent($message->intentId));

            self::assertSame(['stored', 7, 42], array_values((array) $this->connection()->fetchAssociative('SELECT status, uid_validity, uid FROM mail_archive WHERE id = ?', [$message->intentId])));
            self::assertSame([2, 1, 1], [$mailbox->searches, $mailbox->appends, $mailbox->verifications]);
            self::assertSame($container->get(MailSnapshotStore::class)->read(MailWorker::intent($container, $message)), $mailbox->appended, 'The Sent copy is the exact submitted MIME.');
            self::assertCount(1, $server->accepted, 'Filing and its retry never submit the mail again.');
            self::assertSame([1, 'accepted'], [(int) $this->connection()->fetchOne('SELECT COUNT(*) FROM mail_intent'), MailWorker::intent($container, $message)->status()->value]);
            // The second storing persists the APPEND budget before the APPEND itself.
            self::assertSame(['pending', 'storing', 'unknown', 'pending', 'storing', 'storing', 'stored'], $this->connection()->fetchFirstColumn("SELECT state FROM mail_event WHERE intent_id = ? AND dimension = 'filing' ORDER BY id", [$message->intentId]));
        } finally {
            $container->get(MailSnapshotStore::class)->delete(MailWorker::intent($container, $message));
        }
    }

    /** Nobody was reached, so nothing is unknown: the copy waits, whether the server fell silent before the lookup or after it. */
    public function testACopyWaitsForASilentMailServerAndIsFiledOnceItAnswers(): void
    {
        $container = self::getContainer();
        $silent = new MailServerNotReached(MailServerNotReached::SILENT);
        $mailbox = $this->mailbox([$silent, new SentMailboxResult('absent'), new SentMailboxResult('absent'), new SentMailboxResult('absent'), new SentMailboxResult('found', 7, 42), $silent], [$silent, $silent, new MailServerNotReached(MailServerNotReached::SILENT, filed: true)]);
        $container->set(SentMailbox::class, $mailbox);
        MailWorker::settings($container);
        $message = MailWorker::queue($container, 'desk@example.invalid', 'admin-test', ['message' => 'Synthetic filing journey.'], null, occasion: 'mail-account-test', copy: $this->explicitImapCopy());

        try {
            MailWorker::handler($container, new RecordingTransport())($message);
            $row = fn (): array => array_values((array) $this->connection()->fetchAssociative('SELECT status, failure_reason, attempts, append_attempts FROM mail_archive WHERE id = ?', [$message->intentId]));

            // Silent before the lookup, then twice between the lookup and the append: none of it counts.
            foreach ([2, 3, 4] as $queued) {
                $container->get(ArchiveMailIntentHandler::class)(new ArchiveMailIntent($message->intentId));
                self::assertSame(['pending', 'mail_server_silent', 0, 0], $row());
                self::assertSame($queued, $this->queuedFilings());
            }
            // Now the server takes the copy and falls silent before it names the UID. That append counts, and the next lookup finds it.
            $container->get(ArchiveMailIntentHandler::class)(new ArchiveMailIntent($message->intentId));
            self::assertSame(['pending', 'mail_server_silent', 0, 1], $row());
            $container->get(ArchiveMailIntentHandler::class)(new ArchiveMailIntent($message->intentId));
            self::assertSame(['stored', null, 1, 1], $row());
            self::assertSame(0, $mailbox->appends, 'The copy that arrived is not filed a second time.');

            // After three days somebody has to look at it.
            $this->connection()->executeStatement("UPDATE mail_archive SET status = 'pending', created_at = '2020-01-01 00:00:00' WHERE id = ?", [$message->intentId]);
            $container->get('doctrine')->resetManager();
            $container->get(ArchiveMailIntentHandler::class)(new ArchiveMailIntent($message->intentId));
            self::assertSame(['failed', 'mail_server_silent', 1, 1], $row());
        } finally {
            $container->get(MailSnapshotStore::class)->delete(MailWorker::intent($container, $message));
        }
    }

    public function testATokenMailIsNeverFiledEvenWithExplicitImapCopy(): void
    {
        $container = self::getContainer();
        $mailbox = $this->mailbox([]);
        $container->set(SentMailbox::class, $mailbox);
        $now = $container->get(Clock::class)->now();
        $user = $container->get(Users::class)->byId(self::staff('filing-reset@example.invalid'));
        self::assertInstanceOf(User::class, $user);
        $container->get(PasswordResetRequests::class)->add(PasswordResetRequest::issue(MailWorker::RECORD_ID, $user, hash('sha256', 'filing-token-canary'), $now->modify('+1 hour'), $now));
        MailWorker::settings($container);
        $link = $container->get(FieldSealer::class)->seal('https://example.invalid/admin/reset-password?token=filing-token-canary');
        $message = MailWorker::queue($container, 'filing-reset@example.invalid', 'visitor', ['link' => $link], null, occasion: 'password-reset', copy: $this->explicitImapCopy());
        $server = new RecordingTransport();

        MailWorker::handler($container, $server)($message);

        self::assertCount(1, $server->accepted);
        self::assertNull(MailWorker::intent($container, $message)->snapshotSha256());
        self::assertSame(['skipped', 'excluded_or_unavailable_content'], array_values((array) $this->connection()->fetchAssociative('SELECT status, failure_reason FROM mail_archive WHERE id = ?', [$message->intentId])));
        self::assertSame(0, $this->queuedFilings());
        self::assertSame([0, 0, 0], [$mailbox->searches, $mailbox->appends, $mailbox->verifications]);
    }

    /**
     * The verified installation account with explicit IMAP copying into Sent, pinned on the intent like the dispatcher does.
     *
     * @return array<string,mixed>
     */
    private function explicitImapCopy(): array
    {
        $now = new \DateTimeImmutable('2026-11-26T09:00:00Z');
        $account = MailAccount::create('Mailbox', 'Sender', ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'smtp', 'password' => null], ['host' => 'imap.example.test', 'port' => 993, 'encryption' => 'tls', 'username' => 'imap', 'password' => null], $now, 'admin');
        $account->updatePolicy(1, 'allowed', 'imap', 'Sent', false, [], $now, 'admin');
        $account->markVerified('imap');
        self::getContainer()->get(MailAccounts::class)->save($account);

        return ['copyMode' => 'imap', 'sentFolder' => 'Sent', 'imapVerified' => true, 'imapAccountId' => $account->id, 'imapAccountVersion' => $account->version(), 'imapFingerprint' => $account->imapFingerprint()];
    }

    /**
     * @param list<SentMailboxResult|MailServerNotReached> $lookups
     * @param list<MailServerNotReached>                   $appends
     *
     * @return SentMailbox&object{searches:int,appends:int,verifications:int,appended:string}
     */
    private function mailbox(array $lookups, array $appends = []): SentMailbox
    {
        return new class($lookups, $appends) implements SentMailbox {
            public int $searches = 0;
            public int $appends = 0;
            public int $verifications = 0;
            public string $appended = '';

            /**
             * @param list<SentMailboxResult|MailServerNotReached> $lookups
             * @param list<MailServerNotReached>                   $silentAppends
             */
            public function __construct(private array $lookups, private array $silentAppends)
            {
            }

            public function search(MailAccount $account, string $folder, string $messageId): SentMailboxResult
            {
                ++$this->searches;

                $next = array_shift($this->lookups) ?? throw new \LogicException('No scripted lookup left.');

                return $next instanceof SentMailboxResult ? $next : throw $next;
            }

            public function append(MailAccount $account, string $folder, string $bytes, \DateTimeImmutable $date): SentMailboxResult
            {
                if ([] !== $this->silentAppends) {
                    throw array_shift($this->silentAppends);
                }
                ++$this->appends;
                $this->appended = $bytes;

                return new SentMailboxResult('found', 7, 42);
            }

            public function verify(MailAccount $account): SentMailboxFolders
            {
                ++$this->verifications;

                return new SentMailboxFolders(['INBOX', 'Sent'], 'Sent', null);
            }
        };
    }

    private function archive(string $id): mixed
    {
        return $this->connection()->fetchOne('SELECT status FROM mail_archive WHERE id = ?', [$id]);
    }

    private function queuedFilings(): int
    {
        return (int) $this->connection()->fetchOne("SELECT COUNT(*) FROM messenger_messages WHERE body LIKE '%ArchiveMailIntent%'");
    }

    private function connection(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }
}
