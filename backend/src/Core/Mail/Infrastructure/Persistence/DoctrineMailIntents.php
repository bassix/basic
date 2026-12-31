<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\ArchiveMailIntent;
use App\Core\Mail\Application\BulkMailPolicy;
use App\Core\Mail\Application\MailBudgetUnavailable;
use App\Core\Mail\Application\MailHistory;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Infrastructure\Budget\MailBudget;
use App\Core\Shared\Application\QueueBacklog;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Messenger\MessageBusInterface;

final readonly class DoctrineMailIntents implements MailIntents, MailHistory, QueueBacklog
{
    private const int EXPORT_BATCH_SIZE = 100;

    public function __construct(
        private EntityManagerInterface $em,
        private MessageBusInterface $bus,
        private MailEventRecorder $events,
        private BulkMailPolicy $bulk,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
    ) {
    }

    /** Flushes at once: the row and its unique ID exist within the caller's transaction, not at an unrelated later flush. */
    public function add(MailIntent $intent): void
    {
        $this->em->persist($intent);
        $this->em->flush();
        $this->events->record($intent->id, 'sending', $intent->status()->value, $intent->failureReason());
    }

    public function addressOf(string $occasion, string $recordId): ?string
    {
        $address = $this->em->createQuery('SELECT i.address FROM ' . MailIntent::class . ' i WHERE i.occasion = :occasion AND i.recordId = :record ORDER BY i.createdAt DESC, i.id DESC')
            ->setParameter('occasion', $occasion)->setParameter('record', $recordId)->setMaxResults(1)->getOneOrNullResult(\Doctrine\ORM\Query::HYDRATE_SINGLE_SCALAR);

        return \is_string($address) ? $address : null;
    }

    public function get(string $id): ?MailIntent
    {
        return $this->em->find(MailIntent::class, $id);
    }

    public function sentToAccount(string $accountId): iterable
    {
        $query = $this->em->createQuery('SELECT i.occasion, i.acceptedAt, i.createdAt, i.recordId FROM ' . MailIntent::class
            . ' i WHERE i.accountOwnerId = :owner AND i.acceptedAt IS NOT NULL ORDER BY i.createdAt, i.id')
            ->setParameter('owner', $accountId)
            ->setMaxResults(self::EXPORT_BATCH_SIZE);

        for ($offset = 0;; $offset += self::EXPORT_BATCH_SIZE) {
            $rows = $query->setFirstResult($offset)->getArrayResult();

            foreach ($rows as $row) {
                $sentAt = $row['acceptedAt'];

                if (!$sentAt instanceof \DateTimeImmutable) {
                    throw new \LogicException('An accepted account mail needs a sending date.');
                }

                yield ['kind' => $row['occasion'], 'sentAt' => $sentAt->format(DATE_ATOM), 'createdAt' => $row['createdAt']->format(DATE_ATOM), 'recordId' => $row['recordId']];
            }

            if (count($rows) < self::EXPORT_BATCH_SIZE) {
                return;
            }
        }
    }

    public function lastToAccount(string $occasion, string $accountId): ?\DateTimeImmutable
    {
        $rows = $this->em->createQuery('SELECT i.createdAt FROM ' . MailIntent::class
            . ' i WHERE i.accountOwnerId = :owner AND i.occasion = :occasion AND i.status NOT IN (:unsent) ORDER BY i.createdAt DESC')
            ->setParameter('owner', $accountId)
            ->setParameter('occasion', $occasion)
            ->setParameter('unsent', [MailIntentStatus::Queued, MailIntentStatus::Failed, MailIntentStatus::Cancelled])
            ->setMaxResults(1)
            ->getArrayResult();
        $createdAt = $rows[0]['createdAt'] ?? null;

        return $createdAt instanceof \DateTimeImmutable ? $createdAt : null;
    }

    public function sentWithoutOwnerForRecords(string $occasion, array $recordIds): iterable
    {
        if ([] === $recordIds) {
            return;
        }
        $query = $this->em->createQuery('SELECT i.acceptedAt, i.createdAt FROM ' . MailIntent::class
            . ' i WHERE i.occasion = :occasion AND i.recordId IN (:records)'
            . ' AND i.accountOwnerId IS NULL AND i.acceptedAt IS NOT NULL ORDER BY i.createdAt, i.id')
            ->setParameter('occasion', $occasion)
            ->setParameter('records', $recordIds);

        foreach ($query->toIterable() as $row) {
            $sentAt = $row['acceptedAt'];

            if (!$sentAt instanceof \DateTimeImmutable) {
                throw new \LogicException('An accepted account mail needs a sending date.');
            }

            yield ['kind' => $occasion, 'sentAt' => $sentAt->format(DATE_ATOM), 'createdAt' => $row['createdAt']->format(DATE_ATOM)];
        }
    }

    public function recordsWithContent(string $occasion): array
    {
        /** @var list<string> $records */
        $records = $this->em->createQuery('SELECT DISTINCT i.recordId FROM ' . MailIntent::class
            . ' i WHERE i.occasion = :occasion AND (i.payload IS NOT NULL OR i.snapshotPath IS NOT NULL OR i.subject IS NOT NULL)')
            ->setParameter('occasion', $occasion)->getSingleColumnResult();

        return $records;
    }

    public function fieldOf(string $occasion, string $recordId, string $field): ?string
    {
        /** @var list<array{payload: ?array<string, mixed>}> $mails */
        $mails = $this->em->createQuery('SELECT i.payload FROM ' . MailIntent::class . ' i WHERE i.occasion = :occasion AND i.recordId = :record ORDER BY i.createdAt DESC, i.id DESC')
            ->setParameter('occasion', $occasion)->setParameter('record', $recordId)->setMaxResults(1)->getArrayResult();
        $request = $mails[0]['payload']['request'] ?? null;
        $value = \is_array($request) && \is_array($request['fields'] ?? null) ? $request['fields'][$field] ?? null : null;

        return \is_string($value) ? $value : null;
    }

    public function sentToStrangers(array $addresses): array
    {
        return array_map(strval(...), $this->em->getConnection()->fetchFirstColumn(
            'SELECT LOWER(address) FROM mail_intent WHERE LOWER(address) IN (?) GROUP BY LOWER(address) HAVING COUNT(account_owner_id) = 0',
            [$addresses],
            [ArrayParameterType::STRING],
        ));
    }

    public function claim(string $id, string $worker, \DateTimeImmutable $now, int $claimTimeout, int $mailsPerHour): ?MailIntent
    {
        $expired = $now->modify(\sprintf('-%d seconds', $claimTimeout));
        $windowStart = $now->modify(\sprintf('-%d seconds', MailBudget::WINDOW_SECONDS));
        // The budget count and the charging UPDATE run under the limiters' database lock (lock_keys, every worker and
        // host), so two workers never charge the last slot twice; MariaDB would refuse the count as a subquery of the
        // updated table, hence two statements under one lock.
        $lock = $this->locks->createLock('mail-budget', 30);

        try {
            $lock->acquire(true);
            $registrationCharged = (int) $this->em->createQuery('SELECT COUNT(i.id) FROM '
                . MailIntent::class
                . ' i WHERE i.budgetedAt > :windowStart AND i.occasion IN (:occasions)')
                ->setParameter(
                    'windowStart',
                    $windowStart
                )->setParameter(
                    'occasions',
                    [
                        'account-confirm',
                        'account-exists',
                        'account-exists-staff',
                        'account-closed',
                    ]
                )->getSingleScalarResult();
            $charged = (int) $this->em->createQuery('SELECT COUNT(i.id) FROM ' . MailIntent::class . ' i WHERE i.budgetedAt > :windowStart')
                ->setParameter('windowStart', $windowStart)->getSingleScalarResult();
        } catch (\Throwable $exception) {
            // Lock store or count unavailable: nothing was claimed or charged; the caller keeps the intent queued (fail closed).
            try {
                $lock->release();
            } catch (\Throwable) {
                // The store cannot clean up either; the lock expires by its TTL and this outcome must still be the budget's.
            }

            throw new MailBudgetUnavailable('The mail budget could not be determined.', 0, $exception);
        }

        try {
            // `takeovers` is assigned before `status`: MariaDB evaluates SET left to right with the new values, the others
            // use the row's old values; this order reads the old status on every engine.
            $claimed = $this->em->createQuery(
                'UPDATE ' . MailIntent::class . ' i SET i.takeovers = CASE WHEN i.status = :sending THEN i.takeovers + 1 ELSE i.takeovers END,'
                . ' i.status = :sending, i.claimedAt = :now, i.claimedBy = :worker, i.budgetedAt = COALESCE(i.budgetedAt, :now)'
                . ' WHERE i.id = :id AND (i.status = :queued OR (i.status = :sending AND i.claimedAt <= :expired AND i.takeovers < 1))'
                . ($charged < $mailsPerHour ? '' : ' AND i.budgetedAt IS NOT NULL')
                . ($registrationCharged < 50 ? '' : " AND (i.budgetedAt IS NOT NULL OR i.occasion NOT IN ('account-confirm', 'account-exists', " .
                    "'account-exists-staff', 'account-closed'))")
            )->setParameter('sending', MailIntentStatus::Sending)->setParameter('queued', MailIntentStatus::Queued)
                ->setParameter('now', $now)->setParameter('worker', $worker)->setParameter('id', $id)->setParameter('expired', $expired)
                ->execute();
        } finally {
            $lock->release();
        }
        // The UPDATE bypassed the unit of work; a loaded instance is stale and cannot be refreshed (readonly fields).
        $stale = $this->em->getUnitOfWork()->tryGetById($id, MailIntent::class);

        if ($stale instanceof MailIntent) {
            $this->em->detach($stale);
        }
        $intent = $this->em->find(MailIntent::class, $id);

        if (!$intent instanceof MailIntent) {
            return null;
        }

        if (1 === $claimed) {
            $this->events->record($id, 'sending', 'sending');

            return $intent;
        }

        // The second expired claim: the domain marks the intent unknown and refuses to send (crash window, R-95-51). The
        // write is conditional on the claim just observed: if its owner completes in between, the owner's result stands.
        $observedOwner = $intent->claimedBy();
        $observedClaim = $intent->claimedAt();

        if (MailIntentStatus::Sending === $intent->status() && null !== $observedOwner && $observedClaim instanceof \DateTimeImmutable && $observedClaim <= $expired && $intent->isBudgeted()) {
            $claimedNow = $intent->claim($worker, $now, $claimTimeout);

            if ($this->writeIfOwner($intent, $observedOwner, $observedClaim) && $claimedNow) {
                return $intent;
            }
        }

        return null;
    }

    public function budgetFreeIn(\DateTimeImmutable $now): int
    {
        $oldest = $this->em->createQuery('SELECT MIN(i.budgetedAt) FROM ' . MailIntent::class . ' i WHERE i.budgetedAt > :windowStart')
            ->setParameter('windowStart', $now->modify(\sprintf('-%d seconds', MailBudget::WINDOW_SECONDS)))->getSingleScalarResult();
        $leaves = \is_string($oldest) ? new \DateTimeImmutable($oldest, new \DateTimeZone('UTC'))->getTimestamp() + MailBudget::WINDOW_SECONDS : $now->getTimestamp();

        return max(1, min(MailBudget::WINDOW_SECONDS, $leaves - $now->getTimestamp()));
    }

    public function writeIfOwner(MailIntent $intent, string $worker, \DateTimeImmutable $claimedAt): bool
    {
        return $this->write($intent, 'i.status = :expected AND i.claimedBy = :worker AND i.claimedAt = :claimedAt', ['expected' => MailIntentStatus::Sending, 'worker' => $worker, 'claimedAt' => $claimedAt]);
    }

    public function acceptWithArchive(MailIntent $intent, MailArchive $archive, string $worker, \DateTimeImmutable $claimedAt): bool
    {
        return $this->em->wrapInTransaction(function () use ($intent, $archive, $worker, $claimedAt): bool {
            if (!$this->writeIfOwner($intent, $worker, $claimedAt)) {
                return false;
            }
            $this->em->persist($archive);
            $this->em->flush();
            $this->events->record($archive->intentId, 'filing', $archive->status(), $archive->failureReason());

            if ('pending' === $archive->status()) {
                $this->bus->dispatch(new ArchiveMailIntent($archive->intentId));
            }

            return true;
        });
    }

    public function writeIfFailed(MailIntent $intent): bool
    {
        return $this->write($intent, 'i.status = :expected', ['expected' => MailIntentStatus::Failed]);
    }

    /** Module-held bulk jobs keep their messages but reserve no admission capacity for contact or system mail. */
    public function queued(): int
    {
        $query = $this->em->createQueryBuilder()->select('COUNT(i.id)')->from(MailIntent::class, 'i')
            ->where('i.status = :status')->setParameter('status', MailIntentStatus::Queued);

        if (!$this->bulk->active()) {
            $query->andWhere('i.occasion NOT LIKE :prefix')->setParameter('prefix', $this->bulk->occasion() . '%');
        }

        return (int) $query->getQuery()->getSingleScalarResult();
    }

    public function queuedAfter(string $occasion, string $address, \DateTimeImmutable $since): bool
    {
        return 0 < (int) $this->em->createQuery('SELECT COUNT(i.id) FROM ' . MailIntent::class . ' i WHERE i.occasion = :occasion AND LOWER(i.address) = :address AND i.createdAt > :since')
            ->setParameter('occasion', $occasion)->setParameter('address', strtolower($address))->setParameter('since', $since)->getSingleScalarResult();
    }

    public function deliveriesOf(string $occasion, array $recordIds): array
    {
        /** @var list<array{recordId:string,status:MailIntentStatus}> $rows */
        $rows = [] === $recordIds ? [] : $this->em->createQuery('SELECT i.recordId, i.status FROM ' . MailIntent::class . ' i WHERE i.occasion = :occasion AND i.recordId IN (:ids) ORDER BY i.createdAt DESC, i.id DESC')
            ->setParameter('occasion', $occasion)->setParameter('ids', $recordIds)->getResult();
        $states = [];

        foreach ($rows as $row) {
            $states[$row['recordId']] ??= $row['status']->value;
        }

        return $states;
    }

    public function deliveryReasonsOf(string $occasion, array $recordIds): array
    {
        /** @var list<array{recordId:string,failureReason:?string}> $rows */
        $rows = [] === $recordIds ? [] : $this->em->createQuery('SELECT i.recordId, i.failureReason FROM ' . MailIntent::class . ' i WHERE i.occasion = :occasion AND i.recordId IN (:ids) ORDER BY i.createdAt DESC, i.id DESC')
            ->setParameter('occasion', $occasion)->setParameter('ids', $recordIds)->getArrayResult();
        $reasons = [];

        foreach ($rows as $row) {
            if (!array_key_exists($row['recordId'], $reasons)) {
                $reasons[$row['recordId']] = $row['failureReason'];
            }
        }

        return $reasons;
    }

    public function deliveryOf(string $occasion, string $recordId): ?string
    {
        $status = $this->em->createQuery('SELECT i.status FROM ' . MailIntent::class . ' i WHERE i.occasion = :occasion AND i.recordId = :record ORDER BY i.createdAt DESC')
            ->setParameter('occasion', $occasion)->setParameter('record', $recordId)->setMaxResults(1)->getOneOrNullResult()['status'] ?? null;

        return $status instanceof MailIntentStatus ? $status->value : null;
    }

    /**
     * One conditional UPDATE with every mutable column of the entity; the instance is detached afterwards, so the unit
     * of work never writes it a second time without the condition.
     *
     * @param array<string, mixed> $parameters
     */
    private function write(MailIntent $intent, string $condition, array $parameters): bool
    {
        $query = $this->em->createQuery(
            'UPDATE ' . MailIntent::class . ' i SET i.status = :status, i.attempts = :attempts, i.takeovers = :takeovers, i.claimedAt = :newClaimedAt,'
            . ' i.claimedBy = :newClaimedBy, i.acceptedAt = :acceptedAt, i.budgetedAt = :budgetedAt, i.failureReason = :failureReason, i.payload = :payload,'
            . ' i.snapshotSha256 = :snapshotSha256, i.snapshotSidecarSha256 = :snapshotSidecarSha256, i.snapshotSize = :snapshotSize, i.snapshotPath = :snapshotPath, i.messageId = :messageId, i.subject = :subject'
            . ' WHERE i.id = :id AND ' . $condition
        )->setParameter('status', $intent->status())->setParameter('attempts', $intent->attempts())->setParameter('takeovers', $intent->takeovers())
            ->setParameter('newClaimedAt', $intent->claimedAt())->setParameter('newClaimedBy', $intent->claimedBy())->setParameter('acceptedAt', $intent->acceptedAt())
            ->setParameter('budgetedAt', $intent->budgetedAt())->setParameter('failureReason', $intent->failureReason())->setParameter('payload', $intent->payload(), Types::JSON)
            ->setParameter('id', $intent->id)->setParameter('snapshotSha256', $intent->snapshotSha256())
            ->setParameter('snapshotSidecarSha256', $intent->snapshotSidecarSha256())->setParameter('snapshotSize', $intent->snapshotSize())->setParameter('snapshotPath', $intent->snapshotPath())
            ->setParameter('messageId', $intent->messageId())->setParameter('subject', $intent->subject());

        foreach ($parameters as $name => $value) {
            $query->setParameter($name, $value);
        }
        $written = $query->execute();
        $this->em->detach($intent);

        if (1 === $written) {
            $this->events->record($intent->id, 'sending', $intent->status()->value, $intent->failureReason());
        }

        return 1 === $written;
    }
}
