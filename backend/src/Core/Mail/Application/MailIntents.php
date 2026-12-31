<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailIntent;

interface MailIntents
{
    public function add(MailIntent $intent): void;

    public function get(string $id): ?MailIntent;

    /**
     * Applies MailIntent::claim() as one conditional UPDATE on the row (no SELECT ... FOR UPDATE, R-95-51), so two
     * workers racing on the same intent get exactly one claim, and charges the mail budget in the same statement
     * (R-95-18): an intent without `budgetedAt` is claimed only while fewer than `mailsPerHour` intents were charged in
     * the last hour and gets `budgetedAt = now`; an intent already charged (retry, takeover, restart) is claimed
     * regardless. Returns the freshly loaded intent when this worker now holds the claim, null otherwise: the budget is
     * exhausted (the intent stays `queued` without `budgetedAt`), the intent is accepted, failed, unknown, claimed by
     * another worker, or just turned `unknown` because its claim expired a second time; `get()` then returns the fresh
     * state. Instances loaded before the call are stale and detached.
     *
     * @throws MailBudgetUnavailable when the budget lock or the count of the hour's charges fails: nothing was claimed or charged
     */
    public function claim(string $id, string $worker, \DateTimeImmutable $now, int $claimTimeout, int $mailsPerHour): ?MailIntent;

    /** Seconds until the oldest charge of the last hour leaves the window (at least 1), for the release of an intent above the budget. */
    public function budgetFreeIn(\DateTimeImmutable $now): int;

    /**
     * Writes the outcome of a claimed intent (charge, unclaim, accept, reject) only if the worker still holds the claim
     * it took at `claimedAt`: false means another worker took the intent over meanwhile and nothing was written, so a
     * slow worker never overwrites the takeover's result (R-95-51). Afterwards the instance is detached.
     */
    public function writeIfOwner(MailIntent $intent, string $worker, \DateTimeImmutable $claimedAt): bool;

    /** Commits SMTP acceptance, an independent archive row and its async message on one DB connection. */
    public function acceptWithArchive(MailIntent $intent, MailArchive $archive, string $worker, \DateTimeImmutable $claimedAt): bool;

    /** Writes a restarted intent only if it is still `failed`; afterwards the instance is detached. */
    public function writeIfFailed(MailIntent $intent): bool;

    /**
     * @param list<string> $addresses in lower case
     *
     * @return list<string> those of them with a mail in the outbox, unless one of these mails belongs to an account
     */
    public function sentToStrangers(array $addresses): array;
}
