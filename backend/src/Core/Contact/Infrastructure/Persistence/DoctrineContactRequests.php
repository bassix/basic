<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Persistence;

use App\Core\Contact\Application\ContactActivities;
use App\Core\Contact\Application\ContactAttachments;
use App\Core\Contact\Application\ContactDeletionLedger;
use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Application\ContactSubmissionContent;
use App\Core\Contact\Application\SubmitContactRequest;
use App\Core\Contact\Application\UnknownContactRequest;
use App\Core\Contact\Domain\ContactActivity;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Shared\Application\AntiSpam\DuplicateGuard;
use App\Core\Shared\Application\AntiSpam\IntakeCounter;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerFilter;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Shared\Infrastructure\Persistence\CustomerMatch;
use Doctrine\DBAL\LockMode;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * The contact rows on the ORM, and with them the two anti-spam ports the contact context owns (R-31-02): the intake
 * counter counts accepted (not `spam`) requests since an instant (R-95-18), the duplicate guard finds the same client and content within
 * the last 60 seconds (R-95-11). Parameterized DQL only; the hashes never leave the database.
 */
final readonly class DoctrineContactRequests implements ContactRequests, IntakeCounter, DuplicateGuard
{
    public const string EMAIL_SORT = 'email';

    public const int DUPLICATE_WINDOW = 60;
    private const string EVERY_STATUS = 'every';

    public function __construct(private EntityManagerInterface $em, private Clock $clock, private ContactReplies $replies, private ContactActivities $activities, private ContactDeletionLedger $deletions, private Transaction $transaction, #[Autowire(service: 'app.limiter_lock_factory')] private LockFactory $locks, private ContactMutationLock $parent, private ContactAttachments $attachments, private ContactSubmissionContent $content)
    {
    }

    public function add(ContactRequest $request): void
    {
        $this->em->persist($request);
        $this->em->flush();
    }

    public function get(string $id): ?ContactRequest
    {
        $loaded = $this->em->getUnitOfWork()->tryGetById($id, ContactRequest::class);

        if ($loaded instanceof ContactRequest) {
            $this->em->detach($loaded);
        }

        return $this->em->find(ContactRequest::class, $id);
    }

    public function getForMutation(string $id): ?ContactRequest
    {
        if (!$this->parent->acquire($id)) {
            return null;
        }

        return $this->current($id);
    }

    public function purgeTrashed(string $id): void
    {
        $request = $this->get($id) ?? throw new UnknownContactRequest();

        if (!$this->removeEligible($request, requireTrash: true)) {
            throw new UnknownContactRequest();
        }
    }

    public function existingIds(array $ids): array
    {
        if ([] === $ids) {
            return [];
        }

        /** @var list<array{id: string}> $rows */
        $rows = $this->em->createQuery('SELECT r.id AS id FROM ' . ContactRequest::class . ' r WHERE r.id IN (:ids) AND r.status <> :trash')
            ->setParameter('ids', $ids)->setParameter('trash', ContactRequestStatus::Trash)->getArrayResult();

        return array_column($rows, 'id');
    }

    public function save(ContactRequest $request): void
    {
        $this->em->flush();
    }

    public function remove(ContactRequest $request): void
    {
        $this->removeEligible($request);
    }

    public function deletionOutcome(string $id): ?bool
    {
        $connection = $this->em->getConnection();
        $present = false !== $connection->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]);
        $tombstone = false !== $connection->fetchOne('SELECT id FROM contact_deletion WHERE id = ?', [$id]);

        if ($present === $tombstone) {
            return null;
        }

        return $tombstone;
    }

    public function release(string $id): bool
    {
        $released = $this->em->createQuery('UPDATE ' . ContactRequest::class . ' r SET r.status = :new WHERE r.id = :id AND r.status = :spam')
            ->setParameter('new', ContactRequestStatus::New)->setParameter('id', $id)->setParameter('spam', ContactRequestStatus::Spam)->execute();
        $loaded = $this->em->getUnitOfWork()->tryGetById($id, ContactRequest::class);

        // A stale copy would hide the new status from the mail plan; it is detached, not refreshed (readonly fields).
        if ($loaded instanceof ContactRequest) {
            $this->em->detach($loaded);
        }

        return 1 === $released;
    }

    public function page(ContactRequestStatus|string|null $status, int $offset, int $limit, string $sort = 'received', string $direction = 'desc', ?string $search = null, ?\DateTimeImmutable $from = null, ?\DateTimeImmutable $to = null, string $assignment = 'team', ?string $actorId = null, ?CustomerFilter $customer = null): array
    {
        $query = $this->filteredQuery($status, $search, $from, $to, $assignment, $actorId, $customer)->select('r')->setFirstResult($offset)->setMaxResults($limit);
        $field = match ($sort) {
            'name' => 'LOWER(r.name)', self::EMAIL_SORT => 'LOWER(r.email)', 'subject' => "LOWER(CASE WHEN r.subject IS NULL OR TRIM(r.subject) = '' THEN r.message ELSE r.subject END)", default => 'r.createdAt',
        };
        $order = 'asc' === strtolower($direction) ? 'ASC' : 'DESC';

        if ('activity' === $status) {
            $query->addSelect('CASE WHEN r.replyUpdatedAt IS NULL THEN 1 ELSE 0 END AS HIDDEN missingReply')
                ->orderBy('r.unreadReply', 'DESC')
                ->addOrderBy('missingReply', 'ASC')
                ->addOrderBy('r.replyUpdatedAt', 'DESC')
                ->addOrderBy('r.createdAt', 'DESC');
        } else {
            $query->orderBy($field, $order);
        }
        $query->addOrderBy('r.id', 'ASC');

        /** @var list<ContactRequest> $requests */
        $requests = $query->getQuery()->getResult();

        return $requests;
    }

    public function matchingCount(ContactRequestStatus|string|null $status, ?string $search, ?\DateTimeImmutable $from, ?\DateTimeImmutable $to, string $assignment = 'team', ?string $actorId = null, ?CustomerFilter $customer = null): int
    {
        return (int) $this->filteredQuery($status, $search, $from, $to, $assignment, $actorId, $customer)->select('COUNT(r.id)')->getQuery()->getSingleScalarResult();
    }

    public function countByStatus(?string $search = null, ?\DateTimeImmutable $from = null, ?\DateTimeImmutable $to = null, string $assignment = 'team', ?string $actorId = null, ?CustomerFilter $customer = null): array
    {
        $counts = array_fill_keys(array_column(ContactRequestStatus::cases(), 'value'), 0);
        $rows = $this->filteredQuery(self::EVERY_STATUS, $search, $from, $to, $assignment, $actorId, $customer)
            ->select('r.status AS status, COUNT(r.id) AS requests')->groupBy('r.status')->getQuery()->getArrayResult();

        foreach ($rows as $row) {
            $status = $row['status'] instanceof ContactRequestStatus ? $row['status'] : ContactRequestStatus::tryFrom((string) $row['status']);

            if ($status instanceof ContactRequestStatus) {
                $counts[$status->value] = (int) $row['requests'];
            }
        }

        return $counts;
    }

    public function acceptedSince(\DateTimeImmutable $since): int
    {
        // Every accepted request counts, whatever the inbox did with it since; only the quarantine does not.
        return (int) $this->em->createQuery('SELECT COUNT(r.id) FROM ' . ContactRequest::class . ' r WHERE r.status <> :spam AND (r.priorStatus IS NULL OR r.priorStatus <> :spam) AND r.createdAt >= :since')
            ->setParameter('spam', ContactRequestStatus::Spam)->setParameter('since', $since)->getSingleScalarResult();
    }

    public function isDuplicate(Submission $submission, string $ipHash): bool
    {
        $content = $this->content->of($submission);

        if (null === $content) {
            return false;
        }
        $count = $this->em->createQuery('SELECT COUNT(r.id) FROM ' . ContactRequest::class . ' r WHERE r.ipHash = :ip AND r.contentHash = :content AND r.createdAt >= :since')
            ->setParameter('ip', $ipHash)
            ->setParameter('content', $content['hash'])
            ->setParameter('since', $this->clock->now()->modify(\sprintf('-%d seconds', self::DUPLICATE_WINDOW)))
            ->getSingleScalarResult();

        return (int) $count > 0;
    }

    public function unassignStaff(string $userId): void
    {
        $this->em->createQuery('UPDATE ' . ContactRequest::class . ' r SET r.assigneeId = NULL WHERE r.assigneeId = :user')
            ->setParameter('user', $userId)->execute();
    }

    public function trashSpamBefore(\DateTimeImmutable $before): int
    {
        $query = $this->em->createQuery('SELECT r.id FROM ' . ContactRequest::class . ' r
            WHERE r.status = :status AND COALESCE(r.restoredAt, r.createdAt) < :before');
        $query->setParameter('status', ContactRequestStatus::Spam);
        $query->setParameter('before', $before);
        $ids = array_column($query->getArrayResult(), 'id');
        $moved = 0;

        foreach ($ids as $id) {
            // As for permanent deletion: admission first, then a writing transaction and the current parent row.
            $lock = $this->locks->createLock(SubmitContactRequest::LOCK, SubmitContactRequest::LOCK_TTL);
            $lock->acquire(true);

            try {
                $changed = $this->transaction->runWriting(function () use ($id, $before): bool {
                    if (!$this->parent->acquire((string) $id, $before)) {
                        return false;
                    }
                    $request = $this->current((string) $id);

                    if (!$request instanceof ContactRequest || !$request->trash()) {
                        return false;
                    }
                    $this->replies->cancelQueuedForContact($request->id);
                    $this->save($request);
                    $this->activities->add(ContactActivity::lifecycle(
                        Uuid::v7()->toRfc4122(),
                        $request->id,
                        'trash',
                        $request->status(),
                        null,
                        $this->clock->now(),
                    ));

                    return true;
                });

                if ($changed) {
                    ++$moved;
                }
            } finally {
                $lock->release();
            }
        }

        return $moved;
    }

    private function current(string $id): ?ContactRequest
    {
        $loaded = $this->em->getUnitOfWork()->tryGetById($id, ContactRequest::class);

        if ($loaded instanceof ContactRequest) {
            $this->em->detach($loaded);
        }
        $query = $this->em->createQuery('SELECT r FROM ' . ContactRequest::class . ' r WHERE r.id = :id')->setParameter('id', $id);

        if (!$this->em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform) {
            $query->setLockMode(LockMode::PESSIMISTIC_WRITE);
        }
        $row = $query->getOneOrNullResult();

        return $row instanceof ContactRequest ? $row : null;
    }

    private function removeEligible(ContactRequest $request, bool $requireTrash = false): bool
    {
        $lock = $this->locks->createLock(SubmitContactRequest::LOCK, SubmitContactRequest::LOCK_TTL);
        $lock->acquire(true);

        try {
            return $this->transaction->runWriting(function () use ($request, $requireTrash): bool {
                if (!$this->parent->acquire($request->id)) {
                    return false;
                }

                $request = $this->current($request->id) ?? throw new UnknownContactRequest();

                if ($requireTrash && ContactRequestStatus::Trash !== $request->status()) {
                    throw new Rejected(Rejection::StateConflict);
                }
                // Eligibility is current, even if get() returned an ORM copy loaded before a competing release.
                $deletedAt = $this->clock->now();
                $operationId = $this->deletions->beginDeletion($request->id, $deletedAt);

                if (false === $this->em->getConnection()->fetchOne('SELECT id FROM contact_deletion WHERE id = ?', [$request->id])) {
                    $this->em->getConnection()->insert('contact_deletion', ['id' => $request->id, 'deleted_at' => $deletedAt->format('Y-m-d H:i:s')]);
                }
                $this->activities->removeForContact($request->id);
                $this->replies->removeForContact($request->id);
                $this->attachments->removeForContact($request->id);
                $this->em->remove($request);
                $this->em->flush();
                $this->transaction->afterCommit(function () use ($operationId): void {
                    $this->deletions->markCommitted($operationId);
                });

                return true;
            });
        } finally {
            $lock->release();
        }
    }

    private function filteredQuery(ContactRequestStatus|string|null $status, ?string $search, ?\DateTimeImmutable $from, ?\DateTimeImmutable $to, string $assignment = 'team', ?string $actorId = null, ?CustomerFilter $customer = null): \Doctrine\ORM\QueryBuilder
    {
        $query = $this->em->createQueryBuilder()->from(ContactRequest::class, 'r');

        if ('mine' === $assignment) {
            $query->andWhere('r.assigneeId = :actor')->setParameter('actor', $actorId);
        } elseif ('unassigned' === $assignment) {
            $query->andWhere('r.assigneeId IS NULL');
        }

        if ($customer instanceof CustomerFilter) {
            $query->andWhere(CustomerMatch::dql('r.email', $customer));

            foreach ($customer->parameters() as $name => $value) {
                $query->setParameter($name, $value);
            }
        }

        if ('activity' === $status) {
            $query->andWhere('(r.status = :new OR (r.status IN (:active) AND r.unreadReply = true))')
                ->setParameter('new', ContactRequestStatus::New)->setParameter('active', [ContactRequestStatus::Read, ContactRequestStatus::Done]);
        } elseif ('open' === $status) {
            $query->andWhere('r.status IN (:open)')->setParameter('open', [ContactRequestStatus::New, ContactRequestStatus::Read]);
        } elseif ($status instanceof ContactRequestStatus) {
            $query->andWhere('r.status = :status')->setParameter('status', $status);
        } elseif (self::EVERY_STATUS !== $status) {
            $query->andWhere('r.status <> :trash')->setParameter('trash', ContactRequestStatus::Trash);
        }

        if (null !== $search && '' !== trim($search)) {
            $needle = str_replace(['!', '%', '_'], ['!!', '!%', '!_'], mb_strtolower(ComposedText::of(trim($search))));
            $query->andWhere("(LOWER(r.name) LIKE :search ESCAPE '!' OR LOWER(r.email) LIKE :search ESCAPE '!' OR LOWER(COALESCE(r.subject, :emptySubject)) LIKE :search ESCAPE '!' OR LOWER(r.message) LIKE :search ESCAPE '!')")
                ->setParameter('search', '%' . $needle . '%')->setParameter('emptySubject', '');
        }

        if ($from instanceof \DateTimeImmutable) {
            $query->andWhere('r.createdAt >= :from')->setParameter('from', $from);
        }

        if ($to instanceof \DateTimeImmutable) {
            $query->andWhere('r.createdAt < :to')->setParameter('to', $to);
        }

        return $query;
    }
}
