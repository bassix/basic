<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\BulkMailPolicy;
use App\Core\Mail\Application\MailDeliveryTally;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailInternalRecipients;
use App\Core\Mail\Application\MailOutboxPrivacy;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;
use Symfony\Component\Messenger\MessageBusInterface;

/** @phpstan-import-type Evidence from MailDeliveryTally */
final readonly class DoctrineMailDeliveryTally implements MailDeliveryTally
{
    public function __construct(private EntityManagerInterface $em, private BulkMailPolicy $bulk, private MailIntents $intents, private MessageBusInterface $bus, private MailInternalRecipients $internalRecipients)
    {
    }

    public function internalRecipientAddresses(): array
    {
        return array_map(strtolower(...), $this->internalRecipients->recipients());
    }

    public function byRecordPrefix(string $occasion, string $recordPrefix): array
    {
        $escaped = str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $recordPrefix);

        /** @var list<array{status: MailIntentStatus, reason: ?string, total: numeric-string|int, erased: numeric-string|int}> $rows */
        $rows = $this->em->createQuery('SELECT i.status AS status, i.failureReason AS reason, COUNT(i.id) AS total, SUM(CASE WHEN i.address LIKE :erased THEN 1 ELSE 0 END) AS erased FROM ' . MailIntent::class . " i WHERE i.occasion = :occasion AND i.recordId LIKE :prefix ESCAPE '!' GROUP BY i.status, i.failureReason")
            ->setParameter('occasion', $occasion)->setParameter('prefix', $escaped . '%')->setParameter('erased', 'anonymized:%')->getArrayResult();

        return array_map(static fn (array $row): array => ['status' => $row['status']->value, 'reason' => $row['reason'], 'count' => (int) $row['total'], 'erased' => (int) $row['erased']], $rows);
    }

    public function outboxMetadata(string $occasion, string $recordPrefix): array
    {
        $query = $this->em->createQueryBuilder()->from(MailIntent::class, 'i')->where('i.occasion = :kind')->andWhere("i.recordId LIKE :prefix ESCAPE '!'")
            ->setParameter('kind', $occasion)->setParameter('prefix', str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $recordPrefix) . '%');
        $intent = (clone $query)->select('i')->orderBy('i.createdAt', 'DESC')->addOrderBy('i.id', 'DESC')->setMaxResults(1)->getQuery()->getOneOrNullResult();
        $report = $query->select('e')->from(MailEvent::class, 'e')->andWhere("e.intentId = i.id AND e.dimension = 'delivery'")->orderBy('e.at', 'DESC')->addOrderBy('e.id', 'DESC')->setMaxResults(1)->getQuery()->getOneOrNullResult();

        return ['route' => $intent instanceof MailIntent ? ($intent->transportRoute ?? (null !== $intent->transportAccountId ? 'account' : 'environment-bootstrap')) : 'environment-bootstrap', 'deliveryReport' => $report instanceof MailEvent ? ['kind' => \in_array($report->state, ['bounced', 'policy', 'delayed'], true) ? $report->state : 'other', 'at' => $report->at->format(DATE_ATOM)] : null];
    }

    public function failures(string $occasion, string $recordPrefix, int $limit, int $offset = 0): array
    {
        $escaped = str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $recordPrefix);

        /** @var list<array{recordId: string, reason: ?string, attempts: int}> $rows */
        $rows = $this->em->createQuery('SELECT i.recordId AS recordId, i.failureReason AS reason, i.attempts AS attempts FROM ' . MailIntent::class . " i WHERE i.occasion = :occasion AND i.status = :failed AND i.recordId LIKE :prefix ESCAPE '!' ORDER BY i.createdAt ASC, i.id ASC")
            ->setParameter('occasion', $occasion)->setParameter('failed', MailIntentStatus::Failed)->setParameter('prefix', $escaped . '%')->setFirstResult($offset)->setMaxResults($limit)->getArrayResult();

        return $rows;
    }

    public function countFailures(string $occasion, string $recordPrefix): int
    {
        $escaped = str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $recordPrefix);

        return (int) $this->em->createQuery('SELECT COUNT(i.id) FROM ' . MailIntent::class . " i WHERE i.occasion = :occasion AND i.status = :failed AND i.recordId LIKE :prefix ESCAPE '!'")
            ->setParameter('occasion', $occasion)->setParameter('failed', MailIntentStatus::Failed)->setParameter('prefix', $escaped . '%')->getSingleScalarResult();
    }

    public function campaignEvidence(array $recordIds): array
    {
        if (\count($recordIds) > 50) {
            throw new \InvalidArgumentException('At most 50 exact record references per page.');
        }
        $query = $this->evidenceQuery(null, 'all');
        $query->andWhere('i.recordId IN (:refs)')->setParameter('refs', $recordIds);

        return $this->evidencePage($query);
    }

    public function campaignRefs(string $recordPrefix, ?string $sending = null, string $report = 'all'): array
    {
        if (1 !== preg_match('/^c[0-9a-f]{14}r$/D', $recordPrefix)) {
            throw new \InvalidArgumentException('A complete campaign record boundary is required.');
        }
        $query = $this->evidenceQuery($sending, $report);
        $query->andWhere('i.recordId LIKE :prefix')->setParameter('prefix', $recordPrefix . '%');
        $this->identityQuery($query);

        /** @var list<array{recordId:string,identity:'recipient'|'internal'|'erased'}> $rows */
        $rows = $query->select('i.recordId, ' . $this->identityExpression() . ' AS identity')
            ->orderBy('i.createdAt', 'ASC')->addOrderBy('i.id', 'ASC')->getQuery()->getArrayResult();
        $refs = [];

        foreach ($rows as $row) {
            $refs[$row['recordId']] ??= $row['identity'];
        }

        return $refs;
    }

    public function restartFailed(string $occasion, array $recordIds): int
    {
        if ([] === $recordIds) {
            return 0;
        }

        return $this->em->wrapInTransaction(function () use ($occasion, $recordIds): int {
            $restarted = 0;

            /** @var list<MailIntent> $intents */
            $intents = $this->em->createQuery('SELECT i FROM ' . MailIntent::class . ' i WHERE i.occasion = :occasion AND i.status = :failed AND i.recordId IN (:ids)')
                ->setParameter('occasion', $occasion)->setParameter('failed', MailIntentStatus::Failed)->setParameter('ids', $recordIds)->getResult();

            foreach ($intents as $intent) {
                $id = $intent->id;
                $intent->restart(true);

                // The conditional write is the idempotency: a second retry that raced this one finds the intent no longer failed.
                if ($this->intents->writeIfFailed($intent)) {
                    $this->bus->dispatch(new SendMailIntent($id));
                    ++$restarted;
                }
            }

            return $restarted;
        });
    }

    private function evidenceQuery(?string $sending, string $report): QueryBuilder
    {
        if ((null !== $sending && null === MailIntentStatus::tryFrom($sending)) || !\in_array($report, ['all', 'any', 'none', 'bounced', 'policy', 'delayed'], true)) {
            throw new \InvalidArgumentException('Unknown evidence filter.');
        }
        // One retained report per intent: hard beats nonterminal, then timestamp and id break ties.
        // Events survive report retention, and carry no address or raw provider response.
        $better = 'SELECT r.id FROM ' . MailEvent::class . ' r WHERE r.intentId = i.id AND r.dimension = :delivery
            AND (r.state = :hard OR e.state <> :hard)
            AND ((r.state = :hard AND e.state <> :hard) OR r.at > e.at OR (r.at = e.at AND r.id > e.id))';
        $query = $this->em->createQueryBuilder()->from(MailIntent::class, 'i')
            ->leftJoin(MailEvent::class, 'e', 'WITH', 'e.intentId = i.id AND e.dimension = :delivery AND NOT EXISTS (' . $better . ')')
            ->where('i.occasion = :occasion')->setParameter('occasion', $this->bulk->occasion())
            ->setParameter('delivery', 'delivery')->setParameter('hard', 'bounced');

        if (null !== $sending) {
            $query->andWhere('i.status = :sending')->setParameter('sending', MailIntentStatus::from($sending));
        }

        if ('any' === $report || 'none' === $report) {
            $query->andWhere('any' === $report ? 'e.id IS NOT NULL' : 'e.id IS NULL');
        } elseif ('all' !== $report) {
            $query->andWhere('e.state = :report')->setParameter('report', $report);
        }

        return $query;
    }

    private function identityExpression(): string
    {
        return "CASE WHEN i.address LIKE :erased THEN 'erased' WHEN LOWER(i.address) IN (:internal) THEN 'internal' ELSE 'recipient' END";
    }

    private function identityQuery(QueryBuilder $query): void
    {
        $internal = $this->internalRecipientAddresses();
        $query->setParameter('erased', 'anonymized:%')->setParameter('internal', [] === $internal ? [''] : $internal);
    }

    /** @return list<Evidence> */
    private function evidencePage(QueryBuilder $query): array
    {
        $this->identityQuery($query);
        $query->select('i.id AS intentId, i.recordId, i.createdAt, i.status, i.failureReason AS reason, i.attempts, i.acceptedAt,
            i.transportRoute AS route, i.transportAccountId AS account, ' . $this->identityExpression() . ' AS identity,
            e.state AS reportKind, e.at AS reportAt')
            ->orderBy('i.createdAt', 'ASC')->addOrderBy('i.id', 'ASC');

        /** @var list<array{intentId:string,recordId:string,createdAt:\DateTimeImmutable,status:MailIntentStatus,reason:?string,attempts:int,acceptedAt:?\DateTimeImmutable,route:?string,account:?string,identity:string,reportKind:?string,reportAt:?\DateTimeImmutable}> $rows */
        $rows = $query->getQuery()->getArrayResult();

        return array_map(static fn (array $row): array => [
            'intentId'   => $row['intentId'], 'recordId' => $row['recordId'], 'createdAt' => $row['createdAt']->format(DATE_ATOM),
            'status'     => $row['status']->value, 'reason' => MailOutboxPrivacy::reason($row['reason']), 'attempts' => $row['attempts'],
            'acceptedAt' => $row['acceptedAt']?->format(DATE_ATOM), 'route' => $row['route'] ?? (null !== $row['account'] ? 'account' : null),
            'identity'   => $row['identity'], 'deliveryReport' => null !== $row['reportKind'] && null !== $row['reportAt']
                ? ['kind' => \in_array($row['reportKind'], ['bounced', 'policy', 'delayed'], true) ? $row['reportKind'] : 'other', 'at' => $row['reportAt']->format(DATE_ATOM)] : null,
        ], $rows);
    }
}
