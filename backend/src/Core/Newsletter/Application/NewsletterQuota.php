<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Shared\Application\Clock;

/**
 * What newsletter-class mail may still queue in the next hour (#1322): the capped rate of `CampaignRate` (site limit minus
 * the reserve for contact, reset and invitation mail) is split in two shares counted over the last hour. Sign-up
 * confirmations are transactional and own a small share (a third of the rate, at most 5) that bulk senders can never take;
 * campaigns, import confirmations and waiting rows share the rest, so a running campaign or a large import cannot starve a visitor.
 */
final readonly class NewsletterQuota
{
    private const int SIGNUP_SHARE_MAX = 5;

    public function __construct(private CampaignRate $rate, private CampaignRecipients $recipients, private Subscribers $subscribers, private Clock $clock)
    {
    }

    /** Mails per hour reserved for sign-up confirmations. */
    public function signupPerHour(): int
    {
        $cap = $this->rate->capPerHour();

        return $cap <= 0 ? 0 : min($cap, self::SIGNUP_SHARE_MAX, max(1, intdiv($cap, 3)));
    }

    /** Mails per hour for campaigns and import confirmations together. */
    public function bulkPerHour(): int
    {
        return max(0, min($this->rate->perHour(), $this->rate->capPerHour() - $this->signupPerHour()));
    }

    /** What campaigns, imports and waiting import rows may still queue. */
    public function remaining(): int
    {
        $since = $this->clock->now()->modify('-1 hour');

        return max(0, $this->bulkPerHour() - $this->recipients->selectedSince($since) - $this->subscribers->mailedSince($since, ConsentRecord::SOURCE_IMPORT));
    }

    /** What sign-up confirmations (and waiting sign-up rows) may still queue. */
    public function signupRemaining(): int
    {
        return max(0, $this->signupPerHour() - $this->subscribers->mailedSince($this->clock->now()->modify('-1 hour'), ConsentRecord::SOURCE_FORM));
    }
}
