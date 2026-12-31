<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/**
 * Delivery evidence and internal routing privacy policy (R-30-35).
 *
 * @phpstan-type Evidence array{intentId:string,recordId:string,createdAt:string,status:string,reason:?string,attempts:int,acceptedAt:?string,route:?string,identity:string,deliveryReport:array{kind:string,at:string}|null}
 */
interface MailDeliveryTally
{
    /** @return list<string> lowercase routing addresses for internal search exclusion and projection only, never response data */
    public function internalRecipientAddresses(): array;

    /**
     * @param string $recordPrefix the start of the record id every intent of the family shares
     *
     * @return list<array{status: string, reason: ?string, count: int, erased: int}> one row per status and failure reason, including anonymous deliveries
     */
    public function byRecordPrefix(string $occasion, string $recordPrefix): array;

    /** @return array{route:string,deliveryReport:array{kind:string,at:string}|null} */
    public function outboxMetadata(string $occasion, string $recordPrefix): array;

    /** @return list<array{recordId: string, reason: ?string, attempts: int}> the `failed` intents of the family, oldest first */
    public function failures(string $occasion, string $recordPrefix, int $limit, int $offset = 0): array;

    /** The total number of failed intents, independent of the failed-list page size. */
    public function countFailures(string $occasion, string $recordPrefix): int;

    /**
     * Exact bulk references only; missing references have no row. No private identity fields.
     *
     * @param list<string> $recordIds at most 50 page references
     *
     * @return list<Evidence>
     */
    public function campaignEvidence(array $recordIds): array;

    /**
     * One statement, exact bulk occasion; complete boundary c + 14 lowercase hex + r only.
     * Sending uses the six intent states; report is all/any/none/bounced/policy/delayed.
     * Keys only, without private address/payload fields or evidence details.
     *
     * @return array<string, 'recipient'|'internal'|'erased'> recordId => identity, in intent order (createdAt, id); first wins
     */
    public function campaignRefs(string $recordPrefix, ?string $sending = null, string $report = 'all'): array;

    /**
     * Puts the `failed` intents of these record ids back in the queue with a fresh delivery plan, together with their messages.
     * An intent that is no longer `failed` (restarted by an earlier call, accepted meanwhile) is left alone: the write is conditional.
     *
     * @param list<string> $recordIds
     *
     * @return int how many were restarted
     */
    public function restartFailed(string $occasion, array $recordIds): int;
}
