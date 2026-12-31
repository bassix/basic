<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Domain;

/**
 * The record that a subscriber was selected for a campaign (R-30-34). `unique(campaign, subscriber)` is the idempotency:
 * a subscriber is selected once, whatever crashes or restarts. `ref` is the record id of the mail intent
 * (`c<14 hex of the campaign>r<20 hex>`): the first 16 characters name the campaign, so the counters of a campaign are
 * the intents whose record id starts with them.
 */
class CampaignRecipient
{
    public function __construct(
        public readonly string $id,
        public readonly string $campaignId,
        public readonly string $subscriberId,
        public readonly string $ref,
        public readonly \DateTimeImmutable $createdAt,
    ) {
    }

    /** `c` and the last 14 hex digits of the campaign id (the random part of a UUID v7). */
    public static function prefix(string $campaignId): string
    {
        return 'c' . substr(str_replace('-', '', $campaignId), -14);
    }

    public static function refOf(string $campaignId, string $recipientId): string
    {
        return self::prefix($campaignId) . 'r' . substr(str_replace('-', '', $recipientId), -20);
    }
}
