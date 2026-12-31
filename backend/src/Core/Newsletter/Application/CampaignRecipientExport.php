<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\CampaignStatus;
use Psr\Log\LoggerInterface;

/** A single current page, selected before privacy exclusions; never a mailable audience. */
final readonly class CampaignRecipientExport
{
    public const array HEADER = ['Primary Email', 'Display Name', 'Sending', 'Reason', 'Accepted at', 'Delivery report', 'Report at', 'Campaign'];

    public function __construct(private Campaigns $campaigns, private CampaignRecipientInspection $inspection, private LoggerInterface $securityLogger)
    {
    }

    /** The controller supplies the authorized door, never a query parameter. */
    public function csv(string $id, CampaignRecipientQuery $query, string $door, string $actor): ?string
    {
        $campaign = $this->campaigns->byId($id);

        if (!$campaign instanceof \App\Core\Newsletter\Domain\Campaign || ('outbox' === $door && CampaignStatus::Draft === $campaign->status())) {
            return null;
        }
        $page = $this->inspection->of($campaign, $query, ['address' => true, 'subscriber' => false, 'retry' => false, 'module' => false], []);
        $csv = CsvCells::line(self::HEADER);
        $rows = 0;

        foreach ($page['items'] as $row) {
            if ('recipient' !== $row['identity'] || !isset($row['address'])) {
                continue;
            }
            $address = $this->clean($row['address']);
            $csv .= CsvCells::line([$address, $row['name'] ?? '', $row['sending'] ?? '', $row['reason'] ?? '',
                $this->utc($row['acceptedAt']), $row['deliveryReport']['kind'] ?? '', $this->utc($row['deliveryReport']['at'] ?? null), $this->clean($campaign->name())]);
            ++$rows;
        }
        // Materialize the bounded body first: normal response delivery cannot skip the journal.
        $this->securityLogger->info('Newsletter campaign recipients exported.', ['event' => 'newsletter_recipient_export', 'actor' => $actor, 'campaign' => $id, 'door' => $door,
            'filter'                                                                     => ['page' => $query->page, 'limit' => $query->limit, 'sending' => $query->sending, 'report' => $query->report, 'search' => null !== $query->q], 'rows' => $rows]);

        return $csv;
    }

    private function clean(string $value): string
    {
        return (string) preg_replace('/\p{C}+/u', ' ', $value);
    }

    private function utc(?string $at): string
    {
        return null === $at ? '' : new \DateTimeImmutable($at)->setTimezone(new \DateTimeZone('UTC'))->format(\DATE_ATOM);
    }
}
