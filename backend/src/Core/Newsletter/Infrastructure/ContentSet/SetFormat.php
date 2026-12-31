<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\ContentSet;

use App\Core\Newsletter\Application\CampaignContent;
use App\Core\Newsletter\Application\ManageLists;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\ConsentRecord;

final class SetFormat
{
    /**
     * @param list<string> $locales
     *
     * @return array<string, string>|null
     */
    public function names(mixed $names, array $locales): ?array
    {
        return ManageLists::names($names, $locales);
    }

    /**
     * @param array<string, mixed> $input
     * @param list<string>         $locales
     *
     * @return array{name: string, content: array<string, array{subject: string, preheader: string, body: string}>}
     */
    public function campaign(array $input, array $locales): array
    {
        $text = CampaignContent::normalise($input, $locales);
        CampaignContent::assertSendable($text['content'], 'en');

        return $text;
    }

    /** @return array{source: string, purpose: string, event: string} */
    public function consent(string $status): array
    {
        $event = match ($status) {
            'pending'      => ConsentRecord::REQUESTED,
            'unsubscribed' => ConsentRecord::WITHDRAWN,
            'blocked'      => ConsentRecord::BLOCKED,
            default        => ConsentRecord::CONFIRMED,
        };

        return ['source' => ConsentRecord::SOURCE_DEMO, 'purpose' => ConsentRecord::PURPOSE_NEWSLETTER, 'event' => $event];
    }

    public function reference(string $campaign, string $recipient): string
    {
        return CampaignRecipient::refOf($campaign, $recipient);
    }
}
