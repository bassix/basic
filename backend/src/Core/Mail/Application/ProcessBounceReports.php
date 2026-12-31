<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailBounceCursor;
use App\Core\Mail\Domain\MailDeliveryReport;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Mail\Domain\MessageId;
use App\Core\Shared\Application\Clock;
use Psr\Log\LoggerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * Bounce matching (R-33-30, R-33-31, R-30-04). A report counts only when it names one of our own accepted intents,
 * carries the mark of that mail (MailProof) and its final recipient is that intent's address, so a forged or foreign
 * report matches nothing. What matches nothing is counted in the log with the reason. A permanent
 * recipient failure (`5.1.x`, action `failed`) is `bounced`; the second one for the same address within 7 days blocks
 * it. Policy, authentication and domain errors (other `5.x.x`) are recorded but never block; `4.x.x` is `delayed`.
 * A burst of hard bounces holds bulk mail only (the safety stop); one intent counts once.
 */
final readonly class ProcessBounceReports
{
    public const int BATCH = 50;
    public const int BLOCK_AFTER = 2;
    public const int WINDOW_DAYS = 7;

    /** Safety stop: at least this many hard bounces among the last STOP_WINDOW bulk mails and at least this share of them. */
    public const int STOP_WINDOW = 200;
    public const int BURST_MIN = 5;
    public const float BURST_SHARE = 0.05;

    public function __construct(
        private MailAccounts $accounts,
        private BounceMailbox $mailbox,
        private MailIntents $intents,
        private MailDeliveryReports $reports,
        private MailSuppressions $suppressions,
        private DsnParser $parser,
        private MailBounceCursors $cursors,
        private BulkMailHolds $holds,
        private Clock $clock,
        private LoggerInterface $logger,
        private ForgetMailRecords $mails,
        private MailProof $proof,
    ) {
    }

    /** @return array{matched:int,unmatched:int,blocked:int,safetyStop:bool}|null null when no verified IMAP account exists */
    public function run(): ?array
    {
        $account = $this->accounts->current();

        if (!$account instanceof MailAccount || !$account->imapVerified()) {
            return null;
        }
        $config = $account->imapConfiguration();
        $source = hash('sha256', json_encode([$config['host'], $config['port'], $config['encryption'], $config['username']], JSON_THROW_ON_ERROR));
        $cursor = $this->cursors->get($source);
        $batch = $this->mailbox->read($account, $cursor?->uidValidity(), $cursor?->lastUid() ?? 0, self::BATCH);
        $done = $batch->cursorReset ? 0 : ($cursor?->lastUid() ?? 0);
        $count = ['matched' => 0, 'unmatched' => 0, 'blocked' => 0];
        $foreign = [];
        $replaced = 0;

        foreach ($batch->messages as $uid => $raw) {
            if ($uid <= $done || $uid > $batch->highestScannedUid) {
                continue;
            }
            $report = $this->parser->parse($raw);
            $intent = $report instanceof DsnReport ? $this->mailOf($report) : $this->unread($raw);

            if (!$report instanceof DsnReport || !$intent instanceof MailIntent) {
                ++$count['unmatched'];

                if (\is_string($intent)) {
                    $foreign[$intent] = ($foreign[$intent] ?? 0) + 1;
                }

                continue;
            }
            ++$count['matched'];
            $replaced += $report->foreignMessageId ? 1 : 0;
            $count['blocked'] += $this->record($report, $intent, $source . ':' . $batch->uidValidity . ':' . $uid) ? 1 : 0;
        }
        $now = $this->clock->now();

        $this->cursors->save($cursor instanceof MailBounceCursor ? $cursor->advanced($batch->uidValidity, max($done, $batch->highestScannedUid), $now) : new MailBounceCursor($source, $batch->uidValidity, $batch->highestScannedUid, $now));
        $stopped = $this->safetyStop();

        if ([] !== $foreign) {
            ksort($foreign);
            // Nobody saw that reports of ordinary mails were dropped (#2835). One line for each run, without an address.
            $this->logger->warning('Delivery reports that match no mail of this site.', $foreign);
        }

        if ($replaced > 0) {
            $this->logger->info('Delivery reports counted by the mark alone, because a relay replaced the Message-ID.', ['reports' => $replaced]);
        }
        $this->logger->info('Bounce mailbox read.', $count + ['safetyStop' => $stopped, 'unreadable' => $batch->unreadable]);

        return $count + ['safetyStop' => $stopped];
    }

    /** @return MailIntent|string|null the mail, or why the report counts for none; null for a report that is no failure */
    private function mailOf(DsnReport $report): MailIntent|string|null
    {
        if (\in_array($report->action, ['delivered', 'relayed', 'expanded'], true)) {
            // `relayed` and `expanded` are no delivery proof; none of the three is a failure either.
            return null;
        }

        $intent = $this->intents->get($report->intentId);
        $proven = $this->proof->matches($report->intentId, $report->proof);

        // The mark of a mail that the outbox has forgotten says more than its Message-ID, which nobody can compare any more.
        if (null !== $report->messageId && !$this->wentOutAs($report->messageId) && ($intent instanceof MailIntent || !$proven)) {
            return 'other_mail';
        }

        // Some relays replace the Message-ID (Amazon SES does it with every mail). The mark stands only in the mail itself, so
        // whoever has it handled that mail and can say something about its recipient only (decided in #3057).
        if ($report->foreignMessageId && !$proven) {
            return 'other_mail';
        }

        if (!$proven) {
            return 'unproven';
        }

        if (!$intent instanceof MailIntent || MailIntentStatus::Accepted !== $intent->status()) {
            return 'unknown_mail';
        }

        return hash_equals(strtolower($intent->address), $report->recipient) ? $intent : 'other_recipient';
    }

    /** Only for the log: a broken report that names a mail of this site, also when only its Message-ID is left. */
    private function unread(string $raw): ?string
    {
        $reason = $this->parser->unread($raw);

        return 'other_mail' === $reason && array_any($this->parser->messageIds($raw), $this->wentOutAs(...)) ? 'unreadable' : $reason;
    }

    /** A mail without a stored Message-ID is older than the update that notes it for every mail (#3057), so it had the old form. */
    private function wentOutAs(string $messageId): bool
    {
        $id = substr($messageId, 1, 36);

        return strtolower($this->intents->get($id)?->messageId() ?? MessageId::old($id)) === $messageId;
    }

    /** @return bool whether the address is blocked now; `$place` tells reports without a Message-ID apart */
    private function record(DsnReport $report, MailIntent $intent, string $place): bool
    {
        // One hard bounce per intent: the first moves it to `bounced`, later reports about it count nowhere. The intent ID is
        // visible to its recipient, so repeated reports (even with fresh Message-IDs) must not add up.
        if ($this->reports->hasHard($intent->id)) {
            return false;
        }
        $hash = hash('sha256', $report->reportMessageId ?? $place);
        $outcome = match (true) {
            'failed' === $report->action && str_starts_with($report->status, '5.1.') => MailDeliveryReport::HARD,
            str_starts_with($report->status, '5.') && 'failed' === $report->action   => MailDeliveryReport::POLICY,
            default                                                                  => MailDeliveryReport::DELAYED,
        };
        $now = $this->clock->now();

        if (!$this->reports->add(new MailDeliveryReport(Uuid::v7()->toRfc4122(), $hash, $intent->id, $report->recipient, $outcome, $report->status, $now))) {
            return false;
        }

        if (MailDeliveryReport::HARD !== $outcome) {
            return false;
        }

        if ($this->reports->hardIntentsSince($report->recipient, $now->modify(\sprintf('-%d days', self::WINDOW_DAYS))) >= self::BLOCK_AFTER && !$this->suppressions->isSuppressed($report->recipient)) {
            $this->suppressions->add(new MailSuppression(Uuid::v7()->toRfc4122(), $report->recipient, 'hard_bounce', $report->status, $now));

            // Somebody may have changed the address meanwhile, perhaps because it does not work (#2827).
            $this->mails->forgetAddressesWithoutReason([$report->recipient]);

            return true;
        }

        return false;
    }

    /**
     * Safety stop (R-30-04): holds only the bulk occasion when hard bounces burst among the last 200
     * bulk mails; contact, system, reset and invitation mail are never held. After a resume only bounces
     * reported later count.
     */
    private function safetyStop(): bool
    {
        if ($this->holds->isHeld()) {
            return false;
        }
        $burst = $this->reports->bulkBurst(self::STOP_WINDOW, $this->holds->resumedAt());

        if ($burst['hard'] < self::BURST_MIN || $burst['hard'] < self::BURST_SHARE * $burst['sent']) {
            return false;
        }
        $this->holds->hold($this->clock->now());
        $this->logger->warning('Bulk sending held by the bounce safety stop.', ['hardBounces' => $burst['hard'], 'sent' => $burst['sent']]);

        return true;
    }
}
