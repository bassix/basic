<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Mail\Application\AcceptedMailReference;
use App\Core\Mail\Application\InboundBatch;
use App\Core\Mail\Application\InboundMessage;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\InboundScan;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\MailRoutingReader;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/** Bounded IMAP observation. A matching sender alone never establishes a contact thread. */
final readonly class ImportContactReplies
{
    public const int BATCH = 50;
    private const string IMPORT_LOCK = 'contact-incoming-import';

    public function __construct(
        private IncomingReplies $mailbox,
        private ReplyReferences $references,
        private ContactRequests $requests,
        private ContactReplies $replies,
        private ContactImportCursors $cursors,
        private Transaction $transaction,
        private Clock $clock,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private MailRoutingReader $routing,
        private ContactStaffDirectory $staff,
    ) {
    }

    public function run(): ?ContactImportCursor
    {
        $lock = $this->locks->createLock(self::IMPORT_LOCK, 300);
        $lock->acquire(true);

        try {
            $key = $this->mailbox->sourceKey();

            if (null === $key) {
                return null;
            }
            $deadline = hrtime(true) + 30_000_000_000;
            $previous = $this->cursors->get($key);
            $changed = $previous instanceof ContactImportCursor && $this->cursors->latest()?->sourceKey !== $key;
            $cursor = $this->scan($key, $previous, false, $deadline, $changed);

            if ($cursor instanceof ContactImportCursor && hrtime(true) < $deadline && $cursor->historyUid < $cursor->historyEnd) {
                return $this->scan($key, $cursor, true, $deadline);
            }

            return $cursor;
        } finally {
            $lock->release();
        }
    }

    private function scan(string $key, ?ContactImportCursor $previous, bool $history, int|float $deadline, bool $changed = false): ?ContactImportCursor
    {
        $after = $history ? ($previous->historyUid ?? 0) : ($previous->lastUid ?? 0);
        $limit = self::BATCH;
        $matches = [];
        $pending = $history ? $previous?->historyPending : $previous?->pending;
        $scan = new InboundScan($key, function (InboundMessage $header, ?string $address = null) use (&$matches): bool {
            $matches[$header->uid] = $this->correlate($header, $address);

            return null !== $matches[$header->uid][0];
        }, function (?string $marker) use ($key, $history, &$pending): void {
            $pending = $marker;
            $this->cursors->checkpoint($key, $marker, $this->clock->now(), $history);
        }, $pending, $history ? $previous?->historyEnd : null, $this->clock->now()->modify('-90 days')->getTimestamp(), deadline: $deadline);

        try {
            $batch = $this->mailbox->read($changed ? null : $previous?->uidValidity, $changed ? 0 : $after, $limit, $scan);
        } catch (\Throwable $error) {
            // A silent server says nothing about the older mail: the mailbox is away, and the recovery goes on later.
            $this->cursors->recordFailure($key, $this->clock->now(), $history && !$this->mailbox->isSilence($error));

            throw $error;
        }

        if (!$batch instanceof InboundBatch) {
            return null;
        }

        if ($batch->accountId !== $key || 1 !== preg_match('/^[a-f0-9]{64}$/D', $key) || $batch->uidValidity < 1 || $batch->highestScannedUid < 0 || \count($batch->messages) > $limit) {
            throw new \RuntimeException('Invalid incoming mailbox batch.');
        }

        foreach ($batch->messages as $message) {
            $matches[$message->uid] ??= $this->correlate($message, $batch->mailboxAddress);
        }

        // Only revalidation and storage share the admission lock with deletion.
        $lock = $this->locks->createLock(SubmitContactRequest::LOCK, SubmitContactRequest::LOCK_TTL);
        $lock->acquire(true);

        try {
            return $this->transaction->runWriting(fn (): ContactImportCursor => $this->store($batch, $previous, $matches, $history, $pending));
        } finally {
            $lock->release();
        }
    }

    /** @param array<int,array{?string,array<string,string>}> $matches */
    private function store(InboundBatch $batch, ?ContactImportCursor $previous, array $matches, bool $history, ?string $pending): ContactImportCursor
    {
        $reset = $batch->cursorReset || $previous?->uidValidity !== $batch->uidValidity;
        $oldUid = $reset ? 0 : ($history ? $previous->historyUid : $previous->lastUid);
        $imported = $previous->importedCount ?? 0;

        $warnings = [];
        $unreadable = $previous->failureCount ?? 0;

        foreach ($batch->messages as $message) {
            if ($message->uid <= $oldUid || $message->uid > $batch->highestScannedUid) {
                throw new \RuntimeException('Incoming mailbox UIDs are out of range.');
            }

            if ($message->fault) {
                if ('unreadable' === $message->textState) {
                    ++$unreadable;
                }

                continue;
            }
            [$matched, $candidates] = $matches[$message->uid];

            foreach ($candidates as $id => $email) {
                if (null !== $matched && $matched !== $id) {
                    continue;
                }
                $request = $this->requests->getForMutation($id);

                if (!$request instanceof ContactRequest || strtolower($request->email) !== $email) {
                    continue;
                }
                $text = mb_strcut(mb_scrub($message->text, 'UTF-8'), 0, 65535, 'UTF-8');
                $hash = hash('sha256', null === $message->messageId ? $email . "\0" . $message->receivedAt->getTimestamp() . "\0" . $text : strtolower($message->messageId));

                if ($this->replies->inboundExists($batch->accountId, $batch->uidValidity, $message, $hash, $id)) {
                    continue;
                }

                if (null === $matched) {
                    if (!$history && !$message->automatic && $request->status()->isInbox() && !$this->ours($message->reportedFrom, $batch->mailboxAddress)) {
                        $request->markReply($this->clock->now(), true);
                        $warnings[$id] = true;
                        $this->requests->save($request);
                    }

                    continue;
                }
                // Scope new hashes to the request while retaining the existing mailbox uniqueness constraint.
                $hash = hash('sha256', $id . ':' . $hash);
                $state = $text !== $message->text ? 'shortened' : $message->textState;
                $request->markReply($this->clock->now(), false);
                $this->requests->save($request);
                $this->replies->add(ContactReply::incoming(Uuid::v7()->toRfc4122(), $id, $text, $message->reportedFrom ?? '', $batch->accountId, $batch->uidValidity, $message->uid, $hash, $message->attachmentPresent, $message->receivedAt, $message->attachments, $message->attachmentCount, $state, $message->automatic));
                ++$imported;
            }
        }

        if (null !== $pending) {
            [$validity, $uid] = explode(':', $pending);

            if ((int) $validity !== $batch->uidValidity || ((int) $uid > $oldUid && (int) $uid <= $batch->highestScannedUid)) {
                $pending = null;
            }
        }
        $cursor = new ContactImportCursor(
            $batch->accountId,
            $batch->uidValidity,
            $history ? ($previous->lastUid ?? 0) : max($oldUid, $batch->highestScannedUid),
            $imported,
            \count($warnings),
            $unreadable,
            $this->clock->now(),
            false,
            $history ? $batch->highestScannedUid : ($reset ? 0 : $previous->historyUid),
            $batch->cursorReset ? $batch->highestScannedUid : ($previous->historyEnd ?? 0),
            $history ? ($previous->hasMore ?? false) : $batch->hasMore,
            $history ? $previous?->pending : $pending,
            !$history && !$reset && $previous->historyFailed,
            $history ? $pending : ($reset ? null : $previous->historyPending),
        );
        $this->cursors->save($cursor);

        return $cursor;
    }

    private function ours(?string $from, ?string $mailbox): bool
    {
        if (null === $from) {
            return false;
        }
        $routing = ($this->routing)();
        $addresses = [$mailbox ?? '', $routing->fromAddress ?? '', $routing->publicReplyAddress ?? '', ...($routing->contactRecipients ?? [])];

        return \in_array(strtolower($from), array_map(strtolower(...), $addresses), true) || $this->staff->hasAddress($from);
    }

    /** @return array{?string,array<string,string>} Matched request and accepted visitor addresses by request. */
    private function correlate(InboundMessage $message, ?string $address): array
    {
        $sender = null !== $message->reportedFrom && MailConfiguration::isAddress($message->reportedFrom) ? strtolower($message->reportedFrom) : null;
        $candidates = $matched = [];
        $ids = array_unique(array_merge([$message->inReplyTo], array_slice($message->references, 0, 19)));

        foreach ($ids as $id) {
            if (null === $id || '' === $id) {
                continue;
            }
            $reference = $this->references->byMessageId($id);

            if (!$reference instanceof AcceptedMailReference || 'visitor' !== $reference->role || !\in_array($reference->occasion, [PlanContactMails::CONFIRMATION, SendContactReply::OCCASION], true)) {
                continue;
            }
            $contactId = $reference->recordId;

            if (SendContactReply::OCCASION === $reference->occasion) {
                $parent = $this->replies->get($contactId);

                if (!$parent instanceof ContactReply || 'outgoing' !== $parent->direction) {
                    continue;
                }
                $contactId = $parent->contactId;
            }
            $email = strtolower($reference->address);
            $candidates[$contactId] = $email;
            $addresses = $reference->replyAddresses;

            if ([] === $addresses && null !== $address && $reference->pruned) {
                $addresses[] = $address;
            }

            if ($email === $sender && [] !== array_intersect(array_map(strtolower(...), $addresses), array_map(strtolower(...), $message->reportedTo))) {
                $matched[$contactId] = true;
            }
        }

        return [1 === \count($matched) ? array_key_first($matched) : null, $candidates];
    }
}
