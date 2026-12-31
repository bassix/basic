<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\CampaignRecipient;

interface CampaignRecipients
{
    /** Persists a selected subscriber; the unique key makes a second selection of the same subscriber fail. */
    public function add(CampaignRecipient $recipient): void;

    public function exists(string $campaignId, string $subscriberId): bool;

    public function byRef(string $ref): ?CampaignRecipient;

    public function countOf(string $campaignId): int;

    /** @return list<array{name:?string,address:string}> Selected recipients still retained after erasure, in stable ID order. */
    public function page(string $campaignId, int $page, int $limit): array;

    /**
     * @param list<string> $internalAddresses lowercase routing addresses excluded from search, even without Mail evidence
     *
     * @return list<string> retained selection refs in selection time, then id order; one statement
     */
    public function refsOf(string $campaignId, ?string $search = null, array $internalAddresses = []): array;

    /**
     * @param list<string> $refs at most 50
     *
     * @return array<string, array{subscriberId:?string,address:?string,name:?string}> keyed by ref; current subscriber data, never a snapshot; missing subscribers have null identities
     */
    public function identitiesOf(array $refs): array;

    /** How many subscribers were selected for any campaign since the instant (the one hourly rate of R-30-34). */
    public function selectedSince(\DateTimeImmutable $since): int;

    /**
     * A retried mail counts against the hourly rate again: its selection time moves to the instant (the quota counts selections of the last hour).
     *
     * @param list<string> $refs
     */
    public function recharge(array $refs, \DateTimeImmutable $now): void;

    /** @return list<array{campaignId: string, ref: string, selectedAt: \DateTimeImmutable}> the campaign mails of one subscriber, oldest first (Art. 15) */
    public function ofSubscriber(string $subscriberId): array;

    /** @return list<string> the record ids (`ref`) of the subscriber's campaign mails; the rows are gone afterwards (erasure) */
    public function removeOfSubscriber(string $subscriberId): array;
}
