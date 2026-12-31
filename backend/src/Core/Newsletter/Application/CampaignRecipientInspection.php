<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailDeliveryTally;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\CampaignStatus;

/**
 * Merge ordered keys across application ports; hydrate only the page, never private Mail entities.
 *
 * @phpstan-type Projection array{address:bool,subscriber:bool,retry:bool,module:bool}
 * @phpstan-type Row array{id:string,ref:string,intentId:?string,identity:string,subscriberId:?string,address?:string,name?:?string,sending:?string,reason:?string,attempts:?int,acceptedAt:?string,route:?string,deliveryReport:array{kind:string,at:string}|null}
 */
final readonly class CampaignRecipientInspection
{
    public function __construct(private CampaignRecipients $recipients, private MailDeliveryTally $tally)
    {
    }

    /**
     * Trusted caller supplies the authorized door's policy and existing CampaignViews counters unchanged.
     * Four data statements here, independent of campaign/page size; no counter recomputation.
     *
     * @param Projection        $projection never taken from query parameters
     * @param array<string,int> $aggregate  existing campaign aggregate, independent of row total
     *
     * @return array{items:list<Row>,total:int,page:int,pages:int,aggregate:array<string,int>,canSearch:bool,retryAvailable:bool}
     */
    public function of(Campaign $campaign, CampaignRecipientQuery $query, array $projection, array $aggregate): array
    {
        if (null !== $query->q && !$projection['address']) {
            throw new \InvalidArgumentException('Recipient search is not permitted.');
        }
        $internalAddresses = $this->tally->internalRecipientAddresses();
        $selections = $this->recipients->refsOf($campaign->id, $query->q, $internalAddresses);
        $refs = $this->tally->campaignRefs(CampaignRecipient::prefix($campaign->id) . 'r', $query->sending, $query->report);
        $all = null === $query->sending && 'all' === $query->report;
        $ordered = [];

        foreach ($selections as $ref) {
            if (($all || isset($refs[$ref])) && (null === $query->q || 'recipient' === ($refs[$ref] ?? 'recipient'))) {
                $ordered[$ref] = true;
            }
        }

        if (null === $query->q) {
            // refsOf is unfiltered here, so an excluded selection cannot become an orphan.
            $selected = array_fill_keys($selections, true);

            foreach ($refs as $ref => $identity) {
                if (!isset($selected[$ref])) {
                    $ordered[$ref] = true;
                }
            }
        }
        $total = \count($ordered);
        $pages = (int) ceil($total / $query->limit);
        $page = min($query->page, max(1, $pages));
        $keys = \array_slice(array_keys($ordered), ($page - 1) * $query->limit, $query->limit);
        $identities = $this->recipients->identitiesOf($keys);
        $evidence = [];

        foreach ($this->tally->campaignEvidence($keys) as $item) {
            $kind = $item['deliveryReport']['kind'] ?? null;
            $matches = match ($query->report) {
                'all'   => true,
                'any'   => null !== $kind,
                'none'  => null === $kind,
                default => $kind === $query->report,
            };

            // A reference can have multiple intents. Details use the same first matching intent as the key read.
            if ($matches && (null === $query->sending || $query->sending === $item['status'])) {
                $evidence[$item['recordId']] ??= $item;
            }
        }
        $items = [];

        foreach ($keys as $ref) {
            $mail = $evidence[$ref] ?? null;
            $person = $identities[$ref] ?? null;
            // Retained subscriber identity must obey routing privacy even when no newsletter intent exists.
            $identity = \in_array(strtolower($person['address'] ?? ''), $internalAddresses, true) ? 'internal' : ($mail['identity'] ?? $refs[$ref] ?? 'recipient');
            $visible = 'recipient' === $identity && null !== ($person['subscriberId'] ?? null);
            $row = [
                'id'           => $ref, 'ref' => $ref, 'intentId' => $mail['intentId'] ?? null,
                'identity'     => 'internal' === $identity ? 'internal' : ($visible ? 'recipient' : 'anonymous'),
                'subscriberId' => $visible && $projection['subscriber'] && $projection['module'] ? $person['subscriberId'] : null,
                'sending'      => $mail['status'] ?? null, 'reason' => $this->reason($mail['reason'] ?? null), 'attempts' => $mail['attempts'] ?? null,
                'acceptedAt'   => $mail['acceptedAt'] ?? null, 'route' => $mail['route'] ?? null, 'deliveryReport' => $mail['deliveryReport'] ?? null,
            ];

            if ($visible && $projection['address'] && null !== ($person['address'] ?? null)) {
                $row['address'] = $person['address'];
                $row['name'] = $person['name'];
            }
            $items[] = $row;
        }

        return ['items' => $items, 'total' => $total, 'page' => $page, 'pages' => $pages, 'aggregate' => $aggregate,
            'canSearch' => $projection['address'], 'retryAvailable' => $projection['retry'] && $projection['module']
                && \in_array($campaign->status(), [CampaignStatus::Sending, CampaignStatus::Paused, CampaignStatus::Sent], true)
                && ($aggregate['failed'] ?? 0) > 0];
    }

    /** Only the recipient dialog's canonical reasons leave this read, never arbitrary provider text. */
    private function reason(?string $reason): ?string
    {
        return null === $reason || \in_array($reason, ['transport_error', 'account_unverified', 'credentials_unavailable', 'route_invalid', 'suppressed', 'render_failed', 'payload_invalid', 'mail_tokens_invalid', 'snapshot_unavailable', 'paused', 'budget_exhausted', 'budget_unavailable', 'claim_expired_twice', 'newsletter_campaign_cancelled', 'newsletter_not_subscribed'], true)
            || 1 === preg_match('/^(?:smtp_[45][0-9]{2}|[245]\.\d{1,3}\.\d{1,3})$/D', $reason) ? $reason : 'other';
    }
}
