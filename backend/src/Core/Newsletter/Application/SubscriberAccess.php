<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailHistory;
use App\Core\Newsletter\Domain\Subscriber;
use Psr\Log\LoggerInterface;

/**
 * What the operator hands out and takes in about subscribers (R-30-23, R-30-24): the CSV of a filter and the access
 * export of one person (GDPR Art. 15). Both are built from the stored rows only; the journal line of the CSV names the
 * filter and the row count, never an address or name.
 */
final readonly class SubscriberAccess
{
    private const array HEADER = ['email', 'status', 'locale', 'created_at', 'confirmed_at', 'unsubscribed_at', 'consent_events', 'consent_source', 'consent_evidence', 'lists', 'name'];

    public function __construct(private SubscriberDirectory $directory, private Subscribers $subscribers, private ConsentRecords $consents, private MailHistory $mails, private CampaignRecipients $campaignRecipients, private Campaigns $campaigns, private NewsletterLists $lists, private LoggerInterface $securityLogger)
    {
    }

    /** @return \Generator<int, string> the CSV in chunks, header first */
    public function csv(SubscriberFilter $filter, string $actor): \Generator
    {
        yield CsvCells::line(self::HEADER);
        $rows = 0;
        $keys = [];

        foreach ($this->lists->all() as $list) {
            $keys[$list->id] = $list->key();
        }

        foreach ($this->directory->all($filter) as $row) {
            $records = $this->consents->of((string) $row['id']);
            ++$rows;

            yield CsvCells::line([
                (string) $row['email'], (string) $row['status'], (string) $row['locale'], (string) $row['createdAt'], (string) $row['confirmedAt'], (string) $row['unsubscribedAt'],
                implode(' ', array_map(static fn (\App\Core\Newsletter\Domain\ConsentRecord $record): string => $record->event, $records)),
                $records[0]->source ?? '',
                implode(' | ', array_filter(array_map(static fn (\App\Core\Newsletter\Domain\ConsentRecord $record): ?string => $record->evidence, $records), static fn (?string $evidence): bool => null !== $evidence && '' !== $evidence)),
                // The keys of the lists, the same text the import column `list` takes.
                implode('|', array_map(static fn (string $id): string => $keys[$id] ?? '', $this->lists->listsOf((string) $row['id']))),
                $row['name'] ?? '',
            ]);
        }
        $this->securityLogger->info('Newsletter subscribers exported.', ['event' => 'newsletter_export', 'actor' => $actor, 'filter' => $filter->describe(), 'rows' => $rows]);
    }

    /** The access export of Art. 15: the same data as `of()`, journaled with the actor.
     *
     * @return array<string, mixed>|null
     */
    public function accessExport(string $id, string $actor): ?array
    {
        $data = $this->of($id);

        if (null !== $data) {
            $this->securityLogger->info('Newsletter subscriber data exported.', ['event' => 'newsletter_access_export', 'actor' => $actor, 'subscriber' => $id]);
        }

        return $data;
    }

    /** @return array<string, mixed>|null null for an unknown id */
    public function of(string $id): ?array
    {
        $subscriber = $this->subscribers->byId($id);

        if (!$subscriber instanceof Subscriber) {
            return null;
        }
        $format = static fn (?\DateTimeImmutable $at): ?string => $at?->format(\DATE_ATOM);

        return [
            'subscriber' => [
                'id'        => $subscriber->id, 'email' => $subscriber->email, 'name' => $subscriber->name(), 'status' => $subscriber->status()->value, 'locale' => $subscriber->locale(), 'textVersion' => $subscriber->textVersion(), 'restorationStatus' => $subscriber->restorationStatus()?->value,
                'createdAt' => $format($subscriber->createdAt), 'confirmedAt' => $format($subscriber->confirmedAt()), 'unsubscribedAt' => $format($subscriber->unsubscribedAt()),
            ],
            'consents' => array_map(static fn (\App\Core\Newsletter\Domain\ConsentRecord $record): array => [
                'purpose' => $record->purpose, 'event' => $record->event, 'textVersion' => $record->textVersion, 'locale' => $record->locale,
                'source'  => $record->source, 'evidence' => $record->evidence, 'occurredAt' => $record->occurredAt->format(\DATE_ATOM),
            ], $this->consents->of($id)),
            'lists' => array_map(fn (string $listId): array => ['id' => $listId, 'key' => $this->lists->byId($listId)?->key()], $this->lists->listsOf($id)),
            'mails' => [
                ...array_map(fn (string $recordId): array => ['kind' => SubscribeToNewsletter::MAIL, 'delivery' => $this->mails->deliveryOf(SubscribeToNewsletter::MAIL, $recordId)], $subscriber->mailRecordIds()),
                // The campaign mails (Art. 15): which campaign, when the person was selected, how the mail ended; never a link or token.
                ...array_map(fn (array $row): array => [
                    'kind'     => 'newsletter', 'campaign' => $this->campaigns->byId($row['campaignId'])?->name(), 'selectedAt' => $row['selectedAt']->format(\DATE_ATOM),
                    'delivery' => $this->mails->deliveryOf('newsletter', $row['ref']),
                ], $this->campaignRecipients->ofSubscriber($id)),
            ],
        ];
    }
}
