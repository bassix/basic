<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Shared\Application\Recovery\JournalReplay;
use App\Core\Shared\Application\Transaction;

/** Applies the erasure ledger after an older database was restored, before the workers start again. */
final readonly class ReplayNewsletterErasures implements JournalReplay
{
    public function __construct(private NewsletterErasureLedger $ledger, private EraseSubscriber $erase, private ForgetMailRecords $mail, private Subscribers $subscribers, private ConsentRecords $consents, private Transaction $transaction)
    {
    }

    /** @return int the number of subscribers that came back with the backup and were erased again */
    public function __invoke(string $path): int
    {
        $ids = $this->ledger->idsFrom($path);
        $live = $this->ledger->livePath();

        // This restore and future restores must cover the same subscribers.
        if ($path !== $live) {
            $this->ledger->idsFrom($live);

            if (!$this->ledger->matchesLive($path)) {
                throw new \RuntimeException('The newsletter erasure ledgers cover different subscribers.');
            }
        }

        $removed = 0;

        foreach ($ids as $id) {
            $removed += $this->erase->replayErasure($id) ? 1 : 0;
        }

        // Erasure wins. Stream only after the first pass has validated every entry.
        $erased = array_flip($ids);
        $processed = 0;

        foreach ($this->ledger->withdrawalsFrom($path) as $record) {
            if (isset($erased[$record->subscriberId])) {
                continue;
            }
            $this->transaction->runWriting(fn () => $this->recover($record, $path));

            if (0 === ++$processed % 500) {
                $this->subscribers->flushAndClear();
            }
        }

        // A previous attempt may have committed the subscriber deletion before mail cleanup failed.
        $this->mail->finishPendingErasures();

        return $removed;
    }

    public function validate(string $path): void
    {
        $this->ledger->idsFrom($path);
    }

    private function recover(ConsentRecord $record, string $path): void
    {
        $subscriber = $this->subscribers->byId($record->subscriberId);

        if (!$subscriber instanceof Subscriber) {
            return;
        }

        // A clock correction can put an earlier confirmation after the click.
        // Only a committed withdrawal later in the journal proves a retry.
        $committed = [];

        foreach ($this->consents->of($subscriber->id) as $known) {
            if ($known->id === $record->id) {
                if (ConsentRecord::WITHDRAWN !== $known->event || $known->occurredAt->getTimestamp() !== $record->occurredAt->getTimestamp()
                    || $known->textVersion !== $record->textVersion || $known->locale !== $record->locale) {
                    throw new \RuntimeException('Conflicting newsletter withdrawal evidence.');
                }

                return;
            }

            if (ConsentRecord::PURPOSE_NEWSLETTER === $known->purpose && ConsentRecord::SOURCE_FORM === $known->source && ConsentRecord::WITHDRAWN === $known->event) {
                $committed[$known->id] = true;
            }
        }

        if ([] === $committed || !$this->hasLaterRetry($path, $record, $committed)) {
            $subscriber->recoverWithdrawal($record->occurredAt);
            $this->subscribers->save($subscriber);
        }
        $this->consents->add($record);
    }

    /** @param array<string, true> $committed */
    private function hasLaterRetry(string $path, ConsentRecord $record, array $committed): bool
    {
        $seen = false;

        foreach ($this->ledger->withdrawalsFrom($path) as $entry) {
            if ($entry->subscriberId !== $record->subscriberId) {
                continue;
            }

            if ($entry->id === $record->id) {
                $seen = true;
            } elseif ($seen && isset($committed[$entry->id])) {
                return true;
            }
        }

        return false;
    }
}
