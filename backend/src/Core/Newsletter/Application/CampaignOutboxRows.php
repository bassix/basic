<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\AggregateOutboxRows;
use App\Core\Mail\Application\MailDeliveryTally;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\CampaignStatus;
use App\Core\Site\Application\SiteBrandReader;

/** One outbox row per campaign (R-30-35), kind `newsletter`, with the counters instead of thousands of per-recipient rows. Drafts have sent nothing and have no row. */
final readonly class CampaignOutboxRows implements AggregateOutboxRows
{
    public function __construct(private Campaigns $campaigns, private CampaignViews $views, private SiteBrandReader $brand, private MailDeliveryTally $tally, private CampaignRecipientInspection $inspection)
    {
    }

    public function rows(array $filter): array
    {
        $default = ($this->brand)()->defaultLocale ?? 'en';
        $rows = [];

        foreach ($this->campaigns->page(1, max(1, $this->campaigns->count())) as $campaign) {
            $summary = $this->views->summary($campaign, $default);
            $at = $campaign->startedAt() ?? $campaign->scheduledAt() ?? $campaign->createdAt;

            if (CampaignStatus::Draft === $campaign->status() || !$this->matches($campaign, $summary['subject'], $at, $filter)) {
                continue;
            }
            $rows[] = [
                'id'                => $campaign->id,
                'kind'              => 'newsletter',
                'createdAt'         => $at->format(\DATE_ATOM),
                'subject'           => $summary['subject'],
                'sending'           => $campaign->status()->value,
                'filing'            => 'unavailable',
                'sourceType'        => 'newsletter',
                'sourceId'          => $campaign->id,
                'sourceLinkId'      => null,
                'snapshotAvailable' => false,
                'recipientCount'    => $summary['counters']['selected'],
                'accountId'         => null,
                'messageId'         => null,
                'size'              => null,
                'acceptedAt'        => null,
                'failureReason'     => $campaign->pausedReason(),
                'transportRoute'    => null,
                'aggregate'         => $summary['counters'],
            ] + $this->tally->outboxMetadata('newsletter', CampaignRecipient::prefix($campaign->id) . 'r');
        }

        return $rows;
    }

    /** @param array<string,mixed> $query
     * @param array{address:bool,subscriber:bool,retry:bool,module:bool} $projection
     *
     * @return array<string,mixed>|null
     */
    public function inspectRecipients(string $id, array $query, array $projection, bool $history = false): ?array
    {
        $query = CampaignRecipientQuery::fromParameters($query);

        if (null !== $query->q && !$projection['address']) {
            throw new \InvalidArgumentException('Recipient search is not permitted.');
        }
        $campaign = $this->campaigns->byId($id);

        if ($history && $campaign instanceof Campaign && CampaignStatus::Draft === $campaign->status()) {
            return null;
        }

        return $campaign instanceof Campaign ? $this->inspection->of($campaign, $query, $projection, $this->views->counters($campaign)) : null;
    }

    /** @param array{from: ?\DateTimeImmutable, to: ?\DateTimeImmutable, q: ?string} $filter */
    private function matches(Campaign $campaign, string $subject, \DateTimeImmutable $at, array $filter): bool
    {
        return (!$filter['from'] instanceof \DateTimeImmutable || $at >= $filter['from'])
            && (!$filter['to'] instanceof \DateTimeImmutable || $at < $filter['to'])
            && (null === $filter['q'] || str_contains(mb_strtolower($subject . ' ' . $campaign->name()), mb_strtolower($filter['q'])));
    }
}
