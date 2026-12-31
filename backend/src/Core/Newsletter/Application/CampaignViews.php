<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailDeliveryTally;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Site\Application\SiteBrandReader;

/** The campaign as the admin reads it (R-30-35): the text, the schedule and the counters of the sending log. Never an address. */
final readonly class CampaignViews
{
    public function __construct(private Campaigns $campaigns, private CampaignRecipients $recipients, private MailDeliveryTally $tally, private SiteBrandReader $brand, private bool $requireTest)
    {
    }

    /** @return array{items: list<array<string, mixed>>, total: int} one page, newest first */
    public function page(int $page, int $limit): array
    {
        return ['items' => array_map(fn (Campaign $campaign): array => $this->summary($campaign, $this->defaultLocale()), $this->campaigns->page($page, $limit)), 'total' => $this->campaigns->count()];
    }

    public function exists(string $id): bool
    {
        return $this->campaigns->byId($id) instanceof Campaign;
    }

    /** @return array<string, mixed>|null */
    public function detailOf(string $id): ?array
    {
        $campaign = $this->campaigns->byId($id);

        return $campaign instanceof Campaign ? $this->detail($campaign, $this->defaultLocale()) : null;
    }

    /** @return array<string, mixed> */
    public function summary(Campaign $campaign, string $defaultLocale): array
    {
        $content = $campaign->content();
        $first = [] === $content ? '' : reset($content)['subject'];

        return [
            'id'                 => $campaign->id,
            'name'               => $campaign->name(),
            'status'             => $campaign->status()->value,
            'version'            => $campaign->version(),
            'subject'            => $content[$defaultLocale]['subject'] ?? $first,
            'languages'          => array_keys($campaign->content()),
            'scheduledAt'        => $campaign->scheduledAt()?->format(\DATE_ATOM),
            'expectedRecipients' => $campaign->expectedRecipients(),
            'startedAt'          => $campaign->startedAt()?->format(\DATE_ATOM),
            'finishedAt'         => $campaign->finishedAt()?->format(\DATE_ATOM),
            'pausedReason'       => $campaign->pausedReason(),
            'createdAt'          => $campaign->createdAt->format(\DATE_ATOM),
            'updatedAt'          => $campaign->updatedAt()->format(\DATE_ATOM),
            'counters'           => $this->counters($campaign),
        ];
    }

    /** @return array<string, mixed> */
    public function detail(Campaign $campaign, string $defaultLocale): array
    {
        return $this->summary($campaign, $defaultLocale) + [
            'content'      => $campaign->content(),
            'target'       => $campaign->target() ?? ['lists' => [], 'segment' => null],
            'tested'       => $campaign->isTested(),
            'testRequired' => $this->requireTest,
            'testedAt'     => $campaign->testedAt()?->format(\DATE_ATOM),
            'testMail'     => $this->testMail($campaign),
            'scheduledBy'  => $campaign->scheduledBy(),
            'createdBy'    => $campaign->createdBy,
        ];
    }

    /** @return array{selected: int, queued: int, sending: int, accepted: int, failed: int, suppressed: int, skipped: int, unknown: int, erased?: int} */
    public function counters(Campaign $campaign): array
    {
        $counters = ['selected' => $this->recipients->countOf($campaign->id), 'queued' => 0, 'sending' => 0, 'accepted' => 0, 'failed' => 0, 'suppressed' => $campaign->skipped(), 'skipped' => 0, 'unknown' => 0];
        $erased = 0;

        foreach ($this->tally->byRecordPrefix('newsletter', CampaignRecipient::prefix($campaign->id) . 'r') as $row) {
            $erased += $row['erased'];

            // Only an accepted delivery restores an erased recipient to the sent denominator.
            // Failed or cancelled mail is not evidence that the erased person was sent this campaign.
            if ('accepted' === $row['status']) {
                $counters['selected'] += $row['erased'];
            }
            $key = match (true) {
                'failed' === $row['status'] && 'suppressed' === $row['reason'] => 'suppressed',
                'cancelled' === $row['status']                                 => 'skipped',
                default                                                        => $row['status'],
            };

            if (isset($counters[$key])) {
                $counters[$key] += $row['count'];
            }
        }

        if ($erased > 0) {
            $counters['erased'] = $erased;
        }

        return $counters;
    }

    /**
     * What became of the mails of the last test send (issue 1796): the state that matters most of them, and the reason
     * code of a failed or unknown one; null without a test or when its mails are no longer kept.
     *
     * @return array{state: string, reason: ?string}|null
     */
    private function testMail(Campaign $campaign): ?array
    {
        $at = $campaign->testedAt();
        $rows = $at instanceof \DateTimeImmutable ? $this->tally->byRecordPrefix('newsletter', TestCampaign::recordPrefix($campaign->id, $at)) : [];

        foreach (['failed', 'unknown', 'cancelled', 'sending', 'queued', 'accepted'] as $state) {
            foreach ($rows as $row) {
                if ($state === $row['status']) {
                    return ['state' => $state, 'reason' => \in_array($state, ['failed', 'unknown'], true) ? $row['reason'] : null];
                }
            }
        }

        return null;
    }

    private function defaultLocale(): string
    {
        return ($this->brand)()->defaultLocale ?? throw new \LogicException('The site settings row is missing; run the seed.');
    }
}
