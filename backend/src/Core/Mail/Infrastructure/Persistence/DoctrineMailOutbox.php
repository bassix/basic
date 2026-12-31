<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\AggregateOutboxRows;
use App\Core\Mail\Application\BulkMailPolicy;
use App\Core\Mail\Application\BusinessMailKinds;
use App\Core\Mail\Application\MailInternalRecipients;
use App\Core\Mail\Application\MailOutbox;
use App\Core\Mail\Application\MailOutboxPrivacy;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\MailSourceLinks;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;

final readonly class DoctrineMailOutbox implements MailOutbox
{
    public function __construct(private EntityManagerInterface $em, private MailSnapshotStore $snapshots, private BulkMailPolicy $bulk, private ?MailSourceLinks $links = null, private ?AggregateOutboxRows $campaigns = null, private ?MailOutboxPrivacy $privacy = null, private ?MailInternalRecipients $internalRecipients = null)
    {
    }

    public function list(array $filter, string $scope): array
    {
        // R-30-35: a campaign is one aggregated row, never one row per recipient.
        $aggregated = 'admin' === $scope && $this->campaigns instanceof AggregateOutboxRows && \in_array($filter['kind'], [null, $this->bulk->occasion()], true)
            ? $this->campaigns->rows(['from' => $filter['from'], 'to' => $filter['to'], 'q' => $filter['q']]) : [];

        $query = $this->em->createQueryBuilder()->from(MailIntent::class, 'i')->leftJoin(MailArchive::class, 'a', 'WITH', 'a.id = i.id');
        $query->leftJoin(MailEvent::class, 'e', 'WITH', "e.intentId = i.id AND e.dimension = 'delivery' AND NOT EXISTS (SELECT newer.id FROM " . MailEvent::class . " newer WHERE newer.intentId = i.id AND newer.dimension = 'delivery' AND (newer.at > e.at OR (newer.at = e.at AND newer.id > e.id)))");
        $this->scope($query, $scope);

        if ('admin' === $scope && $this->campaigns instanceof AggregateOutboxRows) {
            $query->andWhere('i.occasion <> :campaignKind')->setParameter('campaignKind', $this->bulk->occasion());
        }

        if (null !== $filter['kind']) {
            $query->andWhere('i.occasion = :kind')->setParameter('kind', $filter['kind']);
        }

        if (null !== $filter['from']) {
            $query->andWhere('i.createdAt >= :from')->setParameter('from', $filter['from']);
        }

        if (null !== $filter['to']) {
            $query->andWhere('i.createdAt < :to')->setParameter('to', $filter['to']);
        }

        if (null !== $filter['q']) {
            // '!' is the explicit escape character: the default backslash is itself a string escape on MariaDB and not a LIKE
            // escape without a clause on SQLite, so only an explicit, ordinary character is literal on all three engines.
            $search = '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], mb_strtolower($filter['q'])) . '%';
            $match = "LOWER(i.subject) LIKE :q ESCAPE '!'";

            if ('admin' === $scope) {
                $internal = array_map(strtolower(...), $this->internalRecipients?->recipients() ?? []);
                $address = "(i.failureReason IS NULL OR i.failureReason NOT IN ('operator_recipient_missing', 'operator_recipient_reserved')) AND LOWER(i.address) LIKE :q ESCAPE '!'";

                if ([] !== $internal) {
                    $address = 'LOWER(i.address) NOT IN (:internalRecipients) AND ' . $address;
                    $query->setParameter('internalRecipients', $internal);
                }
                $match = '(' . $match . ' OR (' . $address . '))';
            }
            $query->andWhere($match)->setParameter('q', $search);
        }
        $problem = "(i.status IN ('failed', 'unknown') OR e.state IN ('bounced', 'policy', 'delayed'))";
        $sent = "(i.status IN ('accepted', 'sent') AND (e.state IS NULL OR e.state NOT IN ('bounced', 'policy', 'delayed')))";
        $views = ['all' => '1 = 1', 'problems' => $problem, 'waiting' => "i.status IN ('queued', 'scheduled', 'sending', 'paused')", 'sent' => $sent, 'copy' => $sent . " AND a.status IN ('failed', 'unknown')"];
        $counts = [];

        foreach ($views as $name => $condition) {
            $counts[$name] = (int) (clone $query)->andWhere($condition)->select('COUNT(i.id)')->getQuery()->getSingleScalarResult();
            $counts[$name] += \count(array_filter($aggregated, fn (array $row): bool => $this->inView($row, $name)));
        }
        $view = $filter['view'] ?? 'all';
        $query->andWhere($views[$view]);

        if (null !== $filter['sending']) {
            $query->andWhere('i.status = :sending')->setParameter('sending', $filter['sending']);
        }

        if (null !== $filter['filing']) {
            $query->andWhere('a.status = :filing')->setParameter('filing', $filter['filing']);
        }

        $aggregated = array_values(array_filter($aggregated, fn (array $row): bool => $this->inView($row, $view) && (null === $filter['sending'] || $row['sending'] === $filter['sending']) && (null === $filter['filing'] || $row['filing'] === $filter['filing'])));
        $total = (int) (clone $query)->select('COUNT(i.id)')->getQuery()->getSingleScalarResult() + \count($aggregated);
        $offset = ($filter['page'] - 1) * $filter['limit'];

        if ($offset >= $total) {
            return ['items' => [], 'total' => $total, 'page' => $filter['page'], 'pages' => (int) ceil($total / $filter['limit']), 'counts' => $counts];
        }
        // At most one position per campaign can shift the intent window. Earlier intents all precede this page.
        $first = max(0, $offset - \count($aggregated));
        $rows = $query->select('i')->orderBy('i.createdAt', 'DESC')->addOrderBy('i.id', 'DESC')
            ->setFirstResult($first)->setMaxResults($offset - $first + $filter['limit'])->getQuery()->getResult();
        $intents = array_values(array_filter($rows, static fn (mixed $row): bool => $row instanceof MailIntent));
        $links = $this->links($intents);
        $items = [];

        foreach ($intents as $row) {
            $items[] = $this->row($row, $this->em->find(MailArchive::class, $row->id), $scope, $links);
        }

        $items = [...array_map(static fn (array $row): array => array_replace($row, ['failureReason' => MailOutboxPrivacy::reason($row['failureReason'] ?? null)]) + ['route' => $row['transportRoute'] ?? 'environment-bootstrap', 'deliveryReport' => null], $aggregated), ...$items];
        usort($items, static function (array $a, array $b): int {
            $byTime = new \DateTimeImmutable($b['createdAt']) <=> new \DateTimeImmutable($a['createdAt']);

            return 0 !== $byTime ? $byTime : strcmp($b['id'], $a['id']);
        });

        return ['items' => \array_slice($this->privacy?->redact($items) ?? $items, $offset - $first, $filter['limit']), 'total' => $total, 'page' => $filter['page'], 'pages' => (int) ceil($total / $filter['limit']), 'counts' => $counts];
    }

    public function recipients(string $id, int $page, int $limit): ?array
    {
        $intent = $this->em->find(MailIntent::class, $id);

        if (!$intent instanceof MailIntent) {
            return null;
        }
        $recipient = str_starts_with($intent->address, 'anonymized:') ? null : $this->recipient($intent);
        $items = null === $recipient || $page > 1 ? [] : [$recipient];
        $total = null === $recipient ? 0 : 1;
        $result = ['items' => $items, 'total' => $total, 'page' => $page, 'pages' => (int) ceil($total / $limit)];

        return $this->privacy?->redact($result) ?? $result;
    }

    public function detail(string $id, string $scope): ?array
    {
        $intent = $this->em->find(MailIntent::class, $id);

        if (!$intent instanceof MailIntent || !$this->permitted($intent, $scope)) {
            return null;
        }
        $archive = $this->em->find(MailArchive::class, $intent->id);
        $view = $this->row($intent, $archive, $scope, $this->links([$intent]));

        if ('admin' === $scope) {
            /** @var list<MailEvent> $events */
            $events = $this->em->createQuery('SELECT e FROM ' . MailEvent::class . ' e WHERE e.intentId = :id ORDER BY e.at ASC, e.id ASC')->setParameter('id', $id)->getResult();
            $view['timeline'] = array_map(static fn (MailEvent $event): array => ['at' => $event->at->format(DATE_ATOM), 'dimension' => $event->dimension, 'state' => $event->state, 'reason' => MailOutboxPrivacy::reason($event->reason)], $events);
            $view['delivery'] = $view['timeline'];
            $view += ['snapshotSha256' => $intent->snapshotSha256(), 'uid' => $archive?->uid(), 'uidValidity' => $archive?->uidValidity(), 'folder' => $archive?->folder, 'resendOf' => $intent->resendOf];
        }

        return $this->privacy?->redact($view) ?? $view;
    }

    /** @return array{recipient?:string,recipientRole?:string} */
    private function destination(MailIntent $intent): array
    {
        // A corrected operator list no longer identifies the old failed destination as private.
        if (\in_array($intent->failureReason(), ['operator_recipient_missing', 'operator_recipient_reserved'], true)) {
            return ['recipientRole' => 'internal'];
        }

        return $this->privacy?->recipient($intent->address) ?? ['recipient' => $intent->address];
    }

    /** @return array{name:?string,address?:string,recipientRole?:string} */
    private function recipient(MailIntent $intent): array
    {
        $projection = $this->destination($intent);

        return isset($projection['recipient'])
            ? ['name' => $intent->recipientName() ?? $this->links?->recipientName($intent->occasion, $intent->recordId, $intent->address), 'address' => $projection['recipient']]
            : ['name' => null, 'recipientRole' => 'internal'];
    }

    /** @param array<string,mixed> $row */
    private function inView(array $row, string $view): bool
    {
        $problem = \in_array($row['sending'], ['failed', 'unknown'], true) || ($row['aggregate']['failed'] ?? 0) + ($row['aggregate']['unknown'] ?? 0) > 0 || \in_array($row['deliveryReport']['kind'] ?? null, ['bounced', 'policy', 'delayed'], true);
        $sent = \in_array($row['sending'], ['accepted', 'sent'], true) && !$problem;

        return match ($view) {
            'problems' => $problem,
            'waiting'  => \in_array($row['sending'], ['queued', 'scheduled', 'sending', 'paused'], true),
            'sent'     => $sent,
            'copy'     => $sent && \in_array($row['filing'], ['failed', 'unknown'], true),
            default    => true,
        };
    }

    private function scope(QueryBuilder $query, string $scope): void
    {
        if ('admin' !== $scope) {
            $kinds = BusinessMailKinds::forScope($scope);

            if ([] === $kinds) {
                $query->andWhere('1 = 0');

                return;
            }
            $query->andWhere('i.occasion IN (:kinds)')->setParameter('kinds', $kinds);
            $query->andWhere('i.address NOT LIKE :erased')->setParameter('erased', 'anonymized:%');
        }
    }

    private function permitted(MailIntent $intent, string $scope): bool
    {
        if ('admin' === $scope) {
            return true;
        }

        if (str_starts_with($intent->address, 'anonymized:')) {
            return false;
        }

        return \in_array($intent->occasion, BusinessMailKinds::forScope($scope), true);
    }

    /**
     * One batched read for the page: the enquiry each contact mail links to.
     *
     * @param list<MailIntent> $intents
     *
     * @return array<string,string>
     */
    private function links(array $intents): array
    {
        $sources = [];

        foreach ($intents as $intent) {
            if (str_starts_with($intent->occasion, 'contact-')) {
                $sources[] = ['occasion' => $intent->occasion, 'recordId' => $intent->recordId];
            }
        }

        return [] === $sources ? [] : ($this->links?->contactRequestIds($sources) ?? []);
    }

    /**
     * @param array<string,string> $links
     *
     * @return array<string,mixed>
     */
    private function row(MailIntent $intent, ?MailArchive $archive, string $scope, array $links): array
    {
        $contact = str_starts_with($intent->occasion, 'contact-');
        $snapshotAvailable = false;

        if ('admin' === $scope && BusinessMailKinds::retainsContent($intent->occasion) && null !== $intent->snapshotSha256()) {
            try {
                $this->snapshots->preview($intent);
                $snapshotAvailable = true;
            } catch (\RuntimeException) {
                // A missing/corrupt file or sidecar is never presented as original content evidence.
            }
        }
        $report = $this->em->getRepository(MailEvent::class)->findOneBy(['intentId' => $intent->id, 'dimension' => 'delivery'], ['at' => 'DESC', 'id' => 'DESC']);
        $view = [
            'id'                => $intent->id,
            'kind'              => $intent->occasion,
            'createdAt'         => $intent->createdAt->format(DATE_ATOM),
            'subject'           => $intent->subject(),
            'sending'           => $intent->status()->value,
            'route'             => $intent->transportRoute ?? (null !== $intent->transportAccountId ? 'account' : 'environment-bootstrap'),
            'deliveryReport'    => $report instanceof MailEvent ? ['kind' => \in_array($report->state, ['bounced', 'policy', 'delayed'], true) ? $report->state : 'other', 'at' => $report->at->format(DATE_ATOM)] : null,
            'filing'            => $archive?->status() ?? 'unavailable',
            'sourceType'        => $contact ? 'contact' : ('comment-notification' === $intent->occasion ? 'news' : 'system'),
            'sourceId'          => $intent->recordId,
            'sourceLinkId'      => $contact ? ($links[$intent->recordId] ?? null) : null,
            'snapshotAvailable' => $snapshotAvailable,
        ];

        if ('admin' === $scope) {
            $view += $this->destination($intent);

            if (isset($view['recipient']) && !str_starts_with($intent->address, 'anonymized:')) {
                $view['recipientName'] = $intent->recipientName() ?? $this->links?->recipientName($intent->occasion, $intent->recordId, $intent->address);
            }
            $view += ['accountId' => $intent->transportAccountId, 'messageId' => $intent->messageId(), 'size' => $intent->snapshotSize(), 'acceptedAt' => $intent->acceptedAt()?->format(DATE_ATOM), 'failureReason' => MailOutboxPrivacy::reason($intent->failureReason()), 'transportRoute' => $intent->transportRoute];
        }

        return $this->privacy?->redact($view) ?? $view;
    }
}
