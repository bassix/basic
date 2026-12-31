<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignStatus;

interface Campaigns
{
    /** A fresh read discards a managed copy loaded before admission, including its cursor and status. */
    public function byId(string $id, bool $fresh = false): ?Campaign;

    /** A scalar read, never the managed row: a long-running worker must see a pause or a cancel made by a web request. */
    public function statusOf(string $id): ?CampaignStatus;

    /** @return array{status: CampaignStatus, target: CampaignTarget}|null Fresh delivery conditions, independent of the identity map. */
    public function deliveryState(string $id): ?array;

    /** Persists a new or changed campaign.
     *
     * @throws CampaignVersionConflict when the row changed since it was read (optimistic lock)
     */
    public function save(Campaign $campaign): void;

    /** @return list<Campaign> newest first */
    public function page(int $page, int $limit): array;

    public function count(): int;

    /** @return list<Campaign> the `scheduled` and `sending` ones, oldest first: the work of the sending job */
    public function active(): array;

    /** @return list<Campaign> every campaign that is not `sent` or `cancelled`: a draft, scheduled, sending or paused one still depends on its target */
    public function unfinished(): array;

    /** Whether an unfinished campaign currently targets the list, read afresh after taking the list's write lock. */
    public function targetsList(string $id): bool;
}
