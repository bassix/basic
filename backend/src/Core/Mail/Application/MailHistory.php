<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** What was already asked for, read by the senders' cooldowns (R-95-19): intents count from their creation, whatever became of them. */
interface MailHistory
{
    /**
     * Internal metadata only; the record id lets Identity verify ownership of an unconfirmed recipient before export.
     *
     * @return iterable<array{kind: string, sentAt: string, createdAt: string, recordId: string}>
     */
    public function sentToAccount(string $accountId): iterable;

    /**
     * Accepted mail without an owner marker, for business keys whose ownership the caller proved.
     *
     * @param list<string> $recordIds
     *
     * @return iterable<array{kind: string, sentAt: string, createdAt: string}>
     */
    public function sentWithoutOwnerForRecords(string $occasion, array $recordIds): iterable;

    /** @return list<string> the records of this occasion whose mails still hold what they said, waiting or sent */
    public function recordsWithContent(string $occasion): array;

    /** One field of what the newest mail for this record still says, sealed if it was queued sealed; null once the mail is emptied. */
    public function fieldOf(string $occasion, string $recordId, string $field): ?string;

    /** Whether an intent of this occasion to this address (compared in lowercase) was created after the given instant. */
    public function queuedAfter(string $occasion, string $address, \DateTimeImmutable $since): bool;

    /**
     * When the newest intent of this occasion for the account was created that went out or is on its way; one that waits,
     * failed or was cancelled has reached nobody. Null when there is none.
     */
    public function lastToAccount(string $occasion, string $accountId): ?\DateTimeImmutable;

    /** The delivery state of the newest intent of this occasion for the record (`queued`, `sending`, `accepted`, `unknown`, `failed`, `cancelled`), null when none was asked for. */
    /** @param list<string> $recordIds
     * @return array<string,string> newest delivery state per record; absent records have no intent
     */
    public function deliveriesOf(string $occasion, array $recordIds): array;

    /** @param list<string> $recordIds
     * @return array<string,?string> newest delivery reason per record
     */
    public function deliveryReasonsOf(string $occasion, array $recordIds): array;

    /** Internal send-time lookup only; never expose the recipient through a public response. */
    public function addressOf(string $occasion, string $recordId): ?string;

    public function deliveryOf(string $occasion, string $recordId): ?string;
}
