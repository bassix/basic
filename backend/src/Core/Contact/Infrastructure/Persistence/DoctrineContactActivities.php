<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Persistence;

use App\Core\Contact\Application\ContactActivities;
use App\Core\Contact\Application\ConversationEntry;
use App\Core\Contact\Domain\ContactActivity;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Infrastructure\IdentityContactAssignmentNotice;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Shared\Application\Transaction;
use Doctrine\Common\Collections\ArrayCollection;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Query\Parameter;

final readonly class DoctrineContactActivities implements ContactActivities
{
    public function __construct(private EntityManagerInterface $em, private ContactMutationLock $parent, private Transaction $transaction, private ForgetMailRecords $mails)
    {
    }

    public function get(string $id): ?ContactActivity
    {
        return $this->em->find(ContactActivity::class, $id);
    }

    public function add(ContactActivity $activity): void
    {
        $this->transaction->runWriting(function () use ($activity): void {
            $activity->recordOrder($this->parent->nextOrder($activity->contactId));
            $this->em->persist($activity);
            $this->em->flush();
        });
    }

    public function page(string $contactId, int $offset, int $limit): array
    {
        /** @var list<ContactActivity> $rows */
        $rows = $this->em->createQuery('SELECT a FROM ' . ContactActivity::class . ' a WHERE a.contactId = :contact ORDER BY a.orderKey DESC')
            ->setParameter('contact', $contactId)->setFirstResult($offset)->setMaxResults($limit)->getResult();

        return $rows;
    }

    public function conversation(string $contactId, int $page, int $limit, bool $withReplies, ?ConversationEntry $before = null): ?array
    {
        $items = [];
        $total = 0;
        $sources = [ContactActivity::class => ContactActivity::class . ' e WHERE e.contactId = :contact' . ($withReplies ? '' : " AND e.kind <> 'note'")];

        if ($withReplies) {
            $sources[ContactReply::class] = ContactReply::class . ' e WHERE e.contactId = :contact';
        }

        $parameters = ['contact' => $contactId];

        if ($before instanceof ConversationEntry) {
            // Missing for a reader who sees no replies.
            $source = $sources[$before->isReply ? ContactReply::class : ContactActivity::class] ?? null;

            /** @var list<array{orderKey:int,createdAt:\DateTimeImmutable}> $found */
            $found = null === $source ? [] : $this->em->createQuery('SELECT e.orderKey, e.createdAt FROM ' . $source . ' AND e.id = :id')->setParameters($this->parameters($parameters + ['id' => $before->id]))->getArrayResult();
            $place = $found[0] ?? null;

            if (null === $place) {
                return null;
            }
            $sources = array_map(static fn (string $from): string => $from . ' AND (e.createdAt < :at OR (e.createdAt = :at AND e.orderKey < :order))', $sources);
            $parameters += ['at' => $place['createdAt'], 'order' => $place['orderKey']];
        }

        foreach ($sources as $from) {
            $total += (int) $this->em->createQuery('SELECT COUNT(e.id) FROM ' . $from)->setParameters($this->parameters($parameters))->getSingleScalarResult();
        }

        if (($page - 1) * $limit >= $total) {
            return ['items' => [], 'total' => $total];
        }

        // Merge only index fields. Message bodies are hydrated for the selected window, at most limit rows.
        foreach ($sources as $type => $from) {
            /** @var list<array{id:string,orderKey:int,createdAt:\DateTimeImmutable}> $rows */
            $rows = $this->em->createQuery('SELECT e.id, e.orderKey, e.createdAt FROM ' . $from . ' ORDER BY e.createdAt DESC, e.orderKey DESC')
                ->setParameters($this->parameters($parameters))->setMaxResults($page * $limit)->getArrayResult();

            foreach ($rows as $row) {
                $items[] = $row + ['type' => $type];
            }
        }
        usort($items, static fn (array $a, array $b): int => [$b['createdAt'], $b['orderKey']] <=> [$a['createdAt'], $a['orderKey']]);
        $selected = \array_slice($items, ($page - 1) * $limit, $limit);
        $entries = [];

        foreach ($sources as $type => $from) {
            $ids = array_column(array_filter($selected, static fn (array $row): bool => $row['type'] === $type), 'id');

            /** @var list<ContactActivity|ContactReply> $rows */
            $rows = [] === $ids ? [] : $this->em->createQuery('SELECT e FROM ' . $type . ' e WHERE e.contactId = :contact AND e.id IN (:ids)')->setParameter('contact', $contactId)->setParameter('ids', $ids)->getResult();
            array_push($entries, ...$rows);
        }
        usort($entries, static fn ($a, $b): int => [$a->createdAt, $a->orderKey] <=> [$b->createdAt, $b->orderKey]);

        return ['items' => $entries, 'total' => $total];
    }

    // Import order identifies the unread revision even when a mailbox backfill predates the newest mail.
    public function latestIncomingId(string $contactId): ?string
    {
        /** @var list<array{id:string}> $rows */
        $rows = $this->em->createQuery('SELECT r.id FROM ' . ContactReply::class . ' r WHERE r.contactId = :contact AND r.direction = :direction ORDER BY r.orderKey DESC')
            ->setParameter('contact', $contactId)->setParameter('direction', 'incoming')->setMaxResults(1)->getArrayResult();

        return $rows[0]['id'] ?? null;
    }

    public function count(string $contactId): int
    {
        return (int) $this->em->createQuery('SELECT COUNT(a.id) FROM ' . ContactActivity::class . ' a WHERE a.contactId = :contact')
            ->setParameter('contact', $contactId)->getSingleScalarResult();
    }

    public function removeForContact(string $contactId): void
    {
        /** @var list<string> $assignments */
        $assignments = $this->em->createQuery('SELECT a.id FROM ' . ContactActivity::class . " a WHERE a.contactId = :contact AND a.kind = 'assignment'")
            ->setParameter('contact', $contactId)->getSingleColumnResult();
        // The notice to a colleague names the visitor. The colleague keeps the entry, without what it said (#2836).
        $this->mails->forget(IdentityContactAssignmentNotice::OCCASION, $assignments, keepRecipient: true);
        $this->em->createQuery('DELETE FROM ' . ContactActivity::class . ' a WHERE a.contactId = :contact')
            ->setParameter('contact', $contactId)->execute();
    }

    public function forgetAuthor(string $userId): void
    {
        $this->em->createQuery('UPDATE ' . ContactActivity::class . " a SET a.message = NULL WHERE a.kind = 'assignment' AND a.message = :user")
            ->setParameter('user', $userId)->execute();
        $this->em->createQuery('UPDATE ' . ContactActivity::class . ' a SET a.authorId = NULL WHERE a.authorId = :user')
            ->setParameter('user', $userId)->execute();
    }

    /**
     * @param array<string, int|string|\DateTimeImmutable> $values
     *
     * @return ArrayCollection<int, Parameter>
     */
    private function parameters(array $values): ArrayCollection
    {
        return new ArrayCollection(array_map(static fn (string $name, int|string|\DateTimeImmutable $value): Parameter => new Parameter($name, $value), array_keys($values), $values));
    }
}
