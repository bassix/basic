<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Persistence;

use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\SendContactReply;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\InboundMessage;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Shared\Application\Transaction;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineContactReplies implements ContactReplies
{
    public function __construct(private EntityManagerInterface $em, private ForgetMailRecords $mails, private ContactMutationLock $parent, private Transaction $transaction, private MailDispatcher $dispatcher)
    {
    }
    public function get(string $id): ?ContactReply
    {
        return $this->em->find(ContactReply::class, $id);
    }
    public function contactIds(array $ids): array
    {
        if ([] === $ids) {
            return [];
        }

        /** @var list<array{id: string, contactId: string}> $rows */
        $rows = $this->em->createQuery('SELECT r.id AS id, r.contactId AS contactId FROM ' . ContactReply::class . ' r WHERE r.id IN (:ids)')
            ->setParameter('ids', $ids)->getArrayResult();

        return array_column($rows, 'contactId', 'id');
    }
    public function add(ContactReply $reply): void
    {
        $this->transaction->runWriting(function () use ($reply): void {
            $reply->recordOrder($this->parent->nextOrder($reply->contactId));
            $this->em->persist($reply);
            $this->em->flush();
        });
    }
    public function page(string $contactId, int $offset, int $limit): array
    {
        /** @var list<ContactReply> $rows */
        $rows = $this->em->createQuery('SELECT r FROM ' . ContactReply::class . ' r WHERE r.contactId = :contact ORDER BY r.createdAt DESC, r.orderKey DESC')
            ->setParameter('contact', $contactId)->setFirstResult($offset)->setMaxResults($limit)->getResult();

        return $rows;
    }
    public function inboundExists(string $sourceKey, int $uidValidity, InboundMessage $message, string $messageIdHash, string $contactId): bool
    {
        $query = $this->em->createQueryBuilder()->select('COUNT(r.id)')->from(ContactReply::class, 'r')
            ->where('r.sourceKey = :source')->andWhere('r.uidValidity = :validity')->andWhere('r.imapUid = :uid')
            ->setParameter('source', $sourceKey)->setParameter('validity', $uidValidity)->setParameter('uid', $message->uid);

        if ((int) $query->getQuery()->getSingleScalarResult() > 0) {
            return true;
        }

        // Older rows without a Message-ID have no persisted hash.
        if (null === $message->messageId) {
            $legacy = $this->em->createQuery('SELECT r.message FROM ' . ContactReply::class . ' r WHERE r.contactId = :contact AND r.messageIdHash IS NULL AND r.reportedFrom = :sender AND r.createdAt = :arrival')
                ->setParameter('contact', $contactId)->setParameter('sender', $message->reportedFrom)->setParameter('arrival', $message->receivedAt)->toIterable();

            foreach ($legacy as $row) {
                if (trim($row['message']) === trim($message->text)) {
                    return true;
                }
            }
        }

        return (int) $this->em->createQuery('SELECT COUNT(r.id) FROM ' . ContactReply::class . ' r WHERE r.contactId = :contact AND r.messageIdHash IN (:messages)')
            ->setParameter('contact', $contactId)->setParameter('messages', [$messageIdHash, hash('sha256', $contactId . ':' . $messageIdHash)])->getSingleScalarResult() > 0;
    }

    public function count(string $contactId): int
    {
        return (int) $this->em->createQuery('SELECT COUNT(r.id) FROM ' . ContactReply::class . ' r WHERE r.contactId = :contact')->setParameter('contact', $contactId)->getSingleScalarResult();
    }
    public function forgetAuthor(string $userId): void
    {
        $this->em->createQuery('UPDATE ' . ContactReply::class . ' r SET r.authorId = NULL WHERE r.authorId = :user')
            ->setParameter('user', $userId)->execute();
    }
    public function cancelQueuedForContact(string $contactId): void
    {
        /** @var list<array{id:string}> $rows */
        $rows = $this->em->createQuery('SELECT r.id FROM ' . ContactReply::class . ' r WHERE r.contactId = :contact AND r.direction = :outgoing')
            ->setParameter('contact', $contactId)->setParameter('outgoing', 'outgoing')->getArrayResult();
        $this->dispatcher->cancelQueued(SendContactReply::OCCASION, array_column($rows, 'id'), 'contact_trashed');
    }

    public function removeForContact(string $contactId): void
    {
        /** @var list<array{id:string}> $rows */
        $rows = $this->em->createQuery('SELECT r.id FROM ' . ContactReply::class . ' r WHERE r.contactId = :contact AND r.direction = :outgoing')
            ->setParameter('contact', $contactId)->setParameter('outgoing', 'outgoing')->getArrayResult();
        $this->mails->forget(SendContactReply::OCCASION, array_column($rows, 'id'));
        $this->mails->forget('contact-operator', [$contactId]);
        $this->mails->forget('contact-confirmation', [$contactId]);
        $this->em->createQuery('DELETE FROM ' . ContactReply::class . ' r WHERE r.contactId = :contact')->setParameter('contact', $contactId)->execute();
    }
}
