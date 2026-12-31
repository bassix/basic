<?php

declare(strict_types=1);

namespace App\Tests\Unit\Newsletter;

use App\Core\Mail\Application\MailDeliveryTally;
use App\Core\Newsletter\Application\CampaignRecipients;
use App\Core\Newsletter\Application\Campaigns;
use App\Core\Newsletter\Application\CampaignViews;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Site\Application\SiteBrandReader;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class CampaignViewsTest extends TestCase
{
    public function testOnlyAcceptedErasedDeliveriesRestoreTheRecipientTotal(): void
    {
        $campaign = new Campaign('campaign', 'News', [], 'editor', new \DateTimeImmutable('2026-11-18'));
        $recipients = self::createStub(CampaignRecipients::class);
        $recipients->method('countOf')->willReturn(3);
        $tally = self::createStub(MailDeliveryTally::class);
        $tally->method('byRecordPrefix')->willReturn([
            ['status' => 'accepted', 'reason' => null, 'count' => 3, 'erased' => 1],
            ['status' => 'failed', 'reason' => 'smtp_unavailable', 'count' => 2, 'erased' => 1],
            ['status' => 'cancelled', 'reason' => null, 'count' => 1, 'erased' => 1],
        ]);
        $views = new CampaignViews(self::createStub(Campaigns::class), $recipients, $tally, self::createStub(SiteBrandReader::class), false);

        self::assertSame([
            'selected'   => 4, 'queued' => 0, 'sending' => 0, 'accepted' => 3, 'failed' => 2,
            'suppressed' => 0, 'skipped' => 1, 'unknown' => 0, 'erased' => 3,
        ], $views->counters($campaign));
    }

    public function testDetailReportsBothTestPoliciesWithoutClaimingTheTextWasTested(): void
    {
        $campaign = new Campaign('campaign', 'News', [], 'editor', new \DateTimeImmutable('2026-11-18'));
        $recipients = self::createStub(CampaignRecipients::class);
        $recipients->method('countOf')->willReturn(0);
        $tally = self::createStub(MailDeliveryTally::class);
        $tally->method('byRecordPrefix')->willReturn([]);

        foreach ([true, false] as $required) {
            $views = new CampaignViews(self::createStub(Campaigns::class), $recipients, $tally, self::createStub(SiteBrandReader::class), $required);
            $detail = $views->detail($campaign, 'en');

            self::assertSame([$required, false], [$detail['testRequired'], $detail['tested']]);
            self::assertArrayNotHasKey('testRequired', $views->summary($campaign, 'en'));
        }
    }
}
