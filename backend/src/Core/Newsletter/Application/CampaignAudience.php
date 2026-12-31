<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

/** Who a campaign goes to (R-30-34): confirmed subscribers of its target without demo consent, read at the moment of use. */
interface CampaignAudience
{
    /** @return array<string, int> confirmed subscribers of the target per language */
    public function perLocale(CampaignTarget $target): array;

    /** Whether the subscriber is confirmed, has no demo consent and matches the target right now; a scalar read for long-running workers. */
    public function isConfirmed(string $subscriberId, CampaignTarget $target = new CampaignTarget()): bool;

    /** Demo addresses are also excluded when they appear in the operator's test recipient catalog. */
    public function isTrashedAddress(string $address): bool;

    public function isDemoAddress(string $address): bool;

    /** @return list<array{id: string, email: string, locale: string, name: ?string}> up to `limit` confirmed subscribers of the target with an id after the cursor, in id order */
    public function after(string $cursor, int $limit, CampaignTarget $target): array;
}
