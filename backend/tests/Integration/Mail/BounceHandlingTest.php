<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\BounceBatch;
use App\Core\Mail\Application\BounceMailbox;
use App\Core\Mail\Application\BulkMailHolds;
use App\Core\Mail\Application\DsnParser;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailBounceCursors;
use App\Core\Mail\Application\MailDeliveryReports;
use App\Core\Mail\Application\MailDeliveryTally;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailProof;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Application\ProcessBounceReports;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\NotificationRequest;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use App\Tests\Unit\Mail\DsnParserTest;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

/**
 * AK-30-01 and AK-30-04 (R-33-30, R-33-31, R-33-07, R-30-04): bounce, block, suppressed, lift; a policy error blocks
 * nothing; a foreign report matches nothing; the pause holds and releases queued mail; a bounce burst pauses sending.
 */
#[Group('critical')]
final class BounceHandlingTest extends KernelTestCase
{
    private const string GHOST = 'ghost@example.com';

    public function testTwoMatchedHardBouncesBlockTheAddressTheNextAttemptEndsSuppressedAndLiftingReleasesIt(): void
    {
        $this->account();
        $first = $this->sent(self::GHOST);
        $second = $this->sent(self::GHOST);

        $this->bounces([$this->dsn($first, 'failed', '5.1.1', 'r1')]);
        self::assertSame(['bounced:5.1.1'], $this->delivery($first), 'the first report is recorded with its status code');
        self::assertFalse($this->suppressions()->isSuppressed(self::GHOST), 'one report blocks nothing');

        $this->bounces([$this->dsn($second, 'failed', '5.1.1', 'r2')]);
        self::assertTrue($this->suppressions()->isSuppressed(self::GHOST), 'the second matched 5.1.x report blocks');

        $third = $this->queued(self::GHOST);
        self::assertSame([], $this->deliver($third), 'nothing reaches the transport');
        self::assertSame(MailIntentStatus::Failed, $this->intent($third)->status());
        self::assertSame('suppressed', $this->intent($third)->failureReason());

        $id = $this->suppressions()->active(10)[0]['id'];
        self::assertTrue($this->suppressions()->lift($id, 'admin', self::getContainer()->get(Clock::class)->now()));
        self::assertFalse($this->suppressions()->isSuppressed(self::GHOST));
        self::assertCount(1, $this->deliver($this->queued(self::GHOST)), 'after lifting the address receives mail again');
    }

    public function testNonterminalNoiseIsCappedButLaterHardBouncesStillSuppressDelivery(): void
    {
        $this->account();
        $first = $this->sent(self::GHOST);
        $second = $this->sent(self::GHOST);
        $reports = [];

        foreach (range(1, 30) as $i) {
            $reports[] = $this->dsn($first, 1 === $i % 2 ? 'delayed' : 'failed', 1 === $i % 2 ? '4.2.0' : '5.7.1', 'noise-' . $i);
        }
        $this->bounces($reports);
        self::assertCount(20, $this->delivery($first));
        self::assertFalse($this->suppressions()->isSuppressed(self::GHOST));
        $this->bounces([$this->dsn($first, 'failed', '5.1.1', 'hard-after-noise'), $this->dsn($second, 'failed', '5.1.1', 'second-hard')]);
        self::assertCount(21, $this->delivery($first));
        self::assertTrue($this->suppressions()->isSuppressed(self::GHOST));
        self::assertSame([], $this->deliver($this->queued(self::GHOST)), 'A cap cannot hide a later permanent failure.');
    }

    public function testAPolicyErrorAForeignReportAndARepeatedReportBlockNothing(): void
    {
        $this->account();
        $first = $this->sent(self::GHOST);
        $second = $this->sent(self::GHOST);
        $stranger = $this->sent('someone@example.com');

        $this->bounces([
            $this->dsn($first, 'failed', '5.7.1', 'p1'),
            $this->dsn($second, 'failed', '5.7.1', 'p2'),
            $this->dsn($second, 'failed', '5.1.1', 'f1'),
            $this->dsn($second, 'failed', '5.1.1', 'f1'),
            $this->dsn($stranger, 'failed', '5.1.1', 'forged', 'victim@example.org'),
        ]);

        self::assertSame(['policy:5.7.1'], $this->delivery($first));
        self::assertSame(['policy:5.7.1', 'bounced:5.1.1'], $this->delivery($second), 'the repeated report counts once');
        self::assertSame([], $this->delivery($stranger), 'a report naming another recipient matches nothing');
        self::assertFalse($this->suppressions()->isSuppressed(self::GHOST));
        self::assertFalse($this->suppressions()->isSuppressed('victim@example.org'));
    }

    public function testTheSendingPauseHoldsQueuedMailAndReleasesIt(): void
    {
        $account = $this->account();
        $this->setPaused($account, true);
        $message = $this->queued('ada@example.com');

        self::assertSame([], $this->deliver($message), 'a paused installation sends nothing');
        self::assertSame(MailIntentStatus::Queued, $this->intent($message)->status());

        $this->setPaused($this->account(), false);
        self::assertCount(1, $this->deliver($message));
        self::assertSame(MailIntentStatus::Accepted, $this->intent($message)->status());
    }

    public function testManyReportsAboutOneIntentBlockNothingAndStopNothing(): void
    {
        $this->account();
        $newsletter = $this->sent(self::GHOST, 'newsletter');
        $reports = [];

        foreach (range(1, 2 * ProcessBounceReports::BURST_MIN) as $i) {
            $reports[] = $this->dsn($newsletter, 'failed', '5.1.1', 'forged-' . $i);
        }
        $result = $this->bounces($reports);

        self::assertFalse($result['safetyStop']);
        self::assertFalse(self::getContainer()->get(BulkMailHolds::class)->isHeld());
        self::assertFalse($this->suppressions()->isSuppressed(self::GHOST), 'one intent is one bounce, however often it is reported');
        self::assertSame(['bounced:5.1.1'], $this->delivery($newsletter));
        $evidence = self::getContainer()->get(MailDeliveryTally::class)->campaignEvidence([MailWorker::RECORD_ID]);
        self::assertSame($newsletter, $evidence[0]['intentId']);
        self::assertSame('accepted', $evidence[0]['status']);
        self::assertNotNull($evidence[0]['acceptedAt']);
        self::assertNotNull($evidence[0]['deliveryReport']);
        self::assertSame('bounced', $evidence[0]['deliveryReport']['kind']);
    }

    public function testABounceBurstHoldsNewsletterMailOnlyAndAResumeHolds(): void
    {
        $this->account();
        $holds = self::getContainer()->get(BulkMailHolds::class);
        $reports = [];

        foreach (range(1, ProcessBounceReports::BURST_MIN) as $i) {
            $address = 'ghost' . $i . '@example.com';
            $reports[] = $this->dsn($this->sent($address, 'newsletter'), 'failed', '5.1.1', 'b' . $i, $address);
        }
        self::assertTrue($this->bounces($reports)['safetyStop']);
        self::assertTrue($holds->isHeld());

        $held = $this->queued('reader@example.org', 'newsletter');
        self::assertSame([], $this->deliver($held), 'newsletter mail waits');
        self::assertSame(MailIntentStatus::Queued, $this->intent($held)->status());
        self::assertCount(1, $this->deliver($this->queued('contact@example.org')), 'contact and system mail keep sending');
        self::assertFalse($this->accounts()->current()?->paused(), 'the account pause is untouched');

        self::assertTrue($holds->resume(self::getContainer()->get(Clock::class)->now()));
        self::assertSame(['safetyStop' => false], ['safetyStop' => $this->bounces($reports)['safetyStop']], 'the old reports do not trip the stop again');
        self::assertFalse($holds->isHeld());
        self::assertCount(1, $this->deliver($held));
    }

    /**
     * @param list<string> $raw
     *
     * @return array{matched:int,unmatched:int,blocked:int,safetyStop:bool}
     */
    private function bounces(array $raw): array
    {
        $c = self::getContainer();
        $mailbox = new readonly class($raw) implements BounceMailbox {
            /** @param list<string> $raw */
            public function __construct(private array $raw)
            {
            }

            public function read(MailAccount $account, ?int $cursorUidValidity, int $afterUid, int $limit): BounceBatch
            {
                $messages = [];

                foreach ($this->raw as $i => $message) {
                    $messages[$afterUid + $i + 1] = $message;
                }

                return new BounceBatch(7, $messages, $afterUid + \count($messages), false, false);
            }
        };
        $process = new ProcessBounceReports($this->accounts(), $mailbox, $c->get(MailIntents::class), $c->get(MailDeliveryReports::class), $this->suppressions(), new DsnParser(), $c->get(MailBounceCursors::class), $c->get(BulkMailHolds::class), $c->get(Clock::class), new NullLogger(), $c->get(ForgetMailRecords::class), $c->get(MailProof::class));
        $result = $process->run();
        self::assertNotNull($result);

        return $result;
    }

    private function dsn(string $intentId, string $action, string $status, string $reportId, string $recipient = self::GHOST): string
    {
        return DsnParserTest::dsn($action, $status, recipient: $recipient, intent: $intentId, reportId: $reportId, proof: self::getContainer()->get(MailProof::class)->of($intentId));
    }

    private function account(): MailAccount
    {
        $current = $this->accounts()->current();

        if ($current instanceof MailAccount) {
            return $current;
        }
        $account = MailAccount::create('Mailbox', 'Sender', ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'smtp', 'password' => null], ['host' => 'imap.example.test', 'port' => 993, 'encryption' => 'tls', 'username' => 'bounce@example.com', 'password' => null], self::getContainer()->get(Clock::class)->now(), 'admin');
        $account->markVerified('imap');
        $this->accounts()->save($account);

        return $account;
    }

    private function setPaused(MailAccount $account, bool $paused): void
    {
        $account->updatePolicy($account->version(), 'allowed', 'none', '', $paused, [], self::getContainer()->get(Clock::class)->now(), 'admin');
        $this->accounts()->save($account);
    }

    private function accounts(): MailAccounts
    {
        return self::getContainer()->get(MailAccounts::class);
    }

    private function suppressions(): MailSuppressions
    {
        return self::getContainer()->get(MailSuppressions::class);
    }

    private function queued(string $address, string $occasion = 'probe-notice'): SendMailIntent
    {
        $c = self::getContainer();
        $fields = ['name' => 'Ada', 'subject' => 'Hello', 'message' => 'Hi'] + ('newsletter' === $occasion ? ['markdown' => 'Hi', 'unsubscribeUrl' => 'https://example.com/unsubscribe/abc'] : []);
        $request = new NotificationRequest($occasion, MailWorker::RECORD_ID, 'visitor', $address, 'en', new BrandingSnapshot('Example Site', 'en', ['en', 'de']), $fields);
        $intent = MailIntent::queueWithId(Uuid::v7()->toRfc4122(), $occasion, MailWorker::RECORD_ID, 'visitor', $address, ['request' => $request->toArray(), 'sender' => ['from' => 'noreply@example.com', 'bounce' => 'bounce@example.com']], $c->get(Clock::class)->now(), null, null);
        $c->get(MailIntents::class)->add($intent);

        return new SendMailIntent($intent->id);
    }

    /** Queues, delivers and returns the intent ID of an accepted mail. */
    private function sent(string $address, string $occasion = 'probe-notice'): string
    {
        $message = $this->queued($address, $occasion);
        self::assertCount(1, $this->deliver($message));

        return $message->intentId;
    }

    /** @return list<\Symfony\Component\Mime\RawMessage> what the SMTP server accepted */
    private function deliver(SendMailIntent $message): array
    {
        $c = self::getContainer();
        MailWorker::settings($c);
        $server = new RecordingTransport([RecordingTransport::ACCEPT], $c->get(\Symfony\Contracts\EventDispatcher\EventDispatcherInterface::class));
        MailWorker::handler($c, $server)($message);

        return $server->accepted;
    }

    private function intent(SendMailIntent|string $message): MailIntent
    {
        return MailWorker::intent(self::getContainer(), \is_string($message) ? new SendMailIntent($message) : $message);
    }

    /** @return list<string> `state:reason` of the delivery events, oldest first */
    private function delivery(string $intentId): array
    {
        $rows = self::getContainer()->get(Connection::class)->fetchAllAssociative("SELECT state, reason FROM mail_event WHERE intent_id = ? AND dimension = 'delivery' ORDER BY id", [$intentId]);

        return array_map(static fn (array $row): string => $row['state'] . ':' . $row['reason'], $rows);
    }
}
