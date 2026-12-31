<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Messenger;

use App\Core\Mail\Application\ArchiveMailIntent;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailArchives;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\SentMailbox;
use App\Core\Mail\Application\SentMailboxResult;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\MailConfiguration;
use Psr\Log\LoggerInterface;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Messenger\Stamp\DelayStamp;

/** Files already accepted mail even while its module is off: no new send, no module hold or silent drop of a pending archive. */
#[AsMessageHandler]
final readonly class ArchiveMailIntentHandler
{
    private string $workerId;

    public function __construct(
        private MailArchives $archives,
        private MailIntents $intents,
        private MailAccounts $accounts,
        private MailSnapshotStore $snapshots,
        private SentMailbox $mailbox,
        private MessageBusInterface $bus,
        private Clock $clock,
        private MailConfiguration $mail,
        private LoggerInterface $logger,
        string $workerId = '',
    ) {
        $this->workerId = '' !== $workerId ? $workerId : \sprintf('%s:%d', (string) gethostname(), getmypid());
    }

    public function __invoke(ArchiveMailIntent $message): void
    {
        $archive = $this->archives->claim($message->intentId, $this->workerId, $this->clock->now(), $this->mail->claimTimeout);

        if (!$archive instanceof MailArchive) {
            return;
        }
        $claim = $archive->claimedAt() ?? $this->clock->now();
        $intent = $this->intents->get($archive->intentId);
        $account = $this->accounts->current();

        if (!$intent instanceof \App\Core\Mail\Domain\MailIntent || MailIntentStatus::Accepted !== $intent->status() || str_starts_with($intent->address, 'anonymized:') || !$account instanceof \App\Core\Mail\Domain\MailAccount || $account->id !== $archive->accountId || !$account->imapVerified() || null === $archive->imapFingerprint || !hash_equals($archive->imapFingerprint, $account->imapFingerprint())) {
            $archive->unknown('source_or_account_unavailable');
            $this->archives->writeIfOwner($archive, $this->workerId, $claim);

            return;
        }

        $appendPrepared = false;

        try {
            $found = $this->mailbox->search($account, $archive->folder, $archive->messageId);

            if ('found' === $found->state) {
                $archive->stored((int) $found->uidValidity, (int) $found->uid, $this->clock->now());
                $this->archives->writeIfOwner($archive, $this->workerId, $claim);

                return;
            }

            if ('uncertain' === $found->state || !$archive->appending()) {
                $archive->unknown('sent_search_uncertain');
                $this->archives->writeIfOwner($archive, $this->workerId, $claim);

                return;
            }

            $appendPrepared = true;

            // Persist the append budget before the external side effect. A crash can then cause at most one repeat.
            if (!$this->archives->writeIfOwner($archive, $this->workerId, $claim)) {
                return;
            }
            $result = $this->snapshots->useForDelivery($intent, fn (string $bytes): SentMailboxResult => $this->mailbox->append($account, $archive->folder, $bytes, $archive->messageDate), $archive);

            if ('found' === $result->state) {
                $archive->stored((int) $result->uidValidity, (int) $result->uid, $this->clock->now());
            } else {
                $archive->unknown('append_uid_unknown');
            }
            $this->archives->writeIfOwner($archive, $this->workerId, $claim);
        } catch (MailServerNotReached $notReached) {
            $archive->postpone($notReached->reason, $this->clock->now(), $appendPrepared && !$notReached->filed);

            // The longer the server stays away, the longer the next try waits: a minute at first, six hours at most.
            if ($this->archives->writeIfOwner($archive, $this->workerId, $claim) && 'pending' === $archive->status()) {
                $age = $this->clock->now()->getTimestamp() - $archive->createdAt->getTimestamp();
                $this->bus->dispatch(new Envelope(new ArchiveMailIntent($archive->intentId), [new DelayStamp(max(60, min(21600, intdiv($age, 2))) * 1000)]));
            }
            $this->logger->warning('Sent copy filing waits for the mail server; SMTP acceptance is unchanged.', ['intentId' => $archive->intentId, 'code' => $notReached->reason]);
        } catch (\Throwable $exception) {
            $archive->retryableFailure('mailbox_or_snapshot_error');

            if ($this->archives->writeIfOwner($archive, $this->workerId, $claim) && 'pending' === $archive->status()) {
                $this->bus->dispatch(new Envelope(new ArchiveMailIntent($archive->intentId), [new DelayStamp(min(3600, 30 * (2 ** min(6, $archive->attempts()))) * 1000)]));
            }
            $this->logger->warning('Sent copy filing failed; SMTP acceptance is unchanged.', ['intentId' => $archive->intentId, 'error' => $exception::class]);
        }
    }
}
