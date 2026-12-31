<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Persistence;

use App\Core\Contact\Application\ContactAttachmentFiles;
use App\Core\Contact\Application\ContactAttachments;
use App\Core\Contact\Application\ContactAttachmentView;
use App\Core\Contact\Domain\ContactAttachment;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Doctrine\ORM\EntityManagerInterface;

/** The attachment rows on the ORM; parameterized DQL only. The files follow their rows: a file is deleted only after the row's removal committed. */
final readonly class DoctrineContactAttachments implements ContactAttachments
{
    private const int CHUNK = 200;

    public function __construct(private EntityManagerInterface $em, private ContactAttachmentFiles $files, private Transaction $transaction)
    {
    }

    public function add(ContactAttachment $attachment): void
    {
        $this->em->persist($attachment);
        $this->em->flush();
    }

    public function pendingOf(string $ownerHash, \DateTimeImmutable $since): int
    {
        return (int) $this->em->createQuery('SELECT COUNT(a.id) FROM ' . ContactAttachment::class . ' a WHERE a.contactId IS NULL AND a.ownerHash = :owner AND a.createdAt >= :since')
            ->setParameter('owner', $ownerHash)->setParameter('since', $since)->getSingleScalarResult();
    }

    public function pendingBytes(\DateTimeImmutable $since): int
    {
        return (int) $this->em->createQuery('SELECT COALESCE(SUM(a.bytes), 0) FROM ' . ContactAttachment::class . ' a WHERE a.contactId IS NULL AND a.createdAt >= :since')
            ->setParameter('since', $since)->getSingleScalarResult();
    }

    public function ownedIds(array $tokens, string $ownerHash): array
    {
        $ids = $this->em->createQuery('SELECT a.id FROM ' . ContactAttachment::class . ' a WHERE a.tokenHash IN (:hashes) AND a.ownerHash = :owner')
            ->setParameter('hashes', $this->hashes($tokens))->setParameter('owner', $ownerHash)->getSingleColumnResult();

        return array_values(array_map(strval(...), $ids));
    }

    public function claim(array $tokens, string $ownerHash, string $contactId, \DateTimeImmutable $since): void
    {
        $hashes = $this->hashes($tokens);
        // One conditional write: of concurrent claims of the same token exactly one succeeds, and every refusal looks the same.
        $claimed = $this->em->createQuery('UPDATE ' . ContactAttachment::class . ' a SET a.contactId = :contact WHERE a.tokenHash IN (:hashes) AND a.contactId IS NULL AND a.ownerHash = :owner AND a.createdAt >= :since')
            ->setParameter('contact', $contactId)->setParameter('hashes', $hashes)->setParameter('owner', $ownerHash)->setParameter('since', $since)->execute();

        if ($claimed !== \count($hashes)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'attachments', 'code' => 'invalid']]);
        }
    }

    public function forContact(string $contactId): array
    {
        $rows = $this->em->createQuery('SELECT a.id, a.name, a.mime, a.bytes FROM ' . ContactAttachment::class . ' a WHERE a.contactId = :contact ORDER BY a.createdAt, a.id')
            ->setParameter('contact', $contactId)->getArrayResult();

        return array_values(array_map(static fn (array $row): ContactAttachmentView => new ContactAttachmentView((string) $row['id'], (string) $row['name'], (string) $row['mime'], (int) $row['bytes']), $rows));
    }

    public function find(string $contactId, string $id): ?ContactAttachment
    {
        $attachment = $this->em->find(ContactAttachment::class, $id);

        return $attachment instanceof ContactAttachment && $attachment->contactId === $contactId ? $attachment : null;
    }

    public function removeForContact(string $contactId): void
    {
        $ids = array_map(strval(...), array_column($this->em->createQuery('SELECT a.id FROM ' . ContactAttachment::class . ' a WHERE a.contactId = :contact')
            ->setParameter('contact', $contactId)->getArrayResult(), 'id'));

        if ([] === $ids) {
            return;
        }
        $this->em->createQuery('DELETE FROM ' . ContactAttachment::class . ' a WHERE a.contactId = :contact')->setParameter('contact', $contactId)->execute();
        $this->transaction->afterCommit(function () use ($ids): void {
            foreach ($ids as $id) {
                $this->files->remove($id);
            }
        });
    }

    public function purge(\DateTimeImmutable $before): int
    {
        $ids = array_map(strval(...), array_column($this->em->createQuery('SELECT a.id FROM ' . ContactAttachment::class . ' a WHERE a.contactId IS NULL AND a.createdAt < :before')
            ->setParameter('before', $before)->getArrayResult(), 'id'));
        $removed = 0;

        foreach (array_chunk($ids, self::CHUNK) as $chunk) {
            // Only a row that is still pending goes: a claim that wins the race keeps its row, and with it its file.
            $removed += $this->em->createQuery('DELETE FROM ' . ContactAttachment::class . ' a WHERE a.id IN (:ids) AND a.contactId IS NULL AND a.createdAt < :before')
                ->setParameter('ids', $chunk)->setParameter('before', $before)->execute();
        }

        // The files of the removed rows, and files that never got a row or lost it to a crash after a commit (retention).
        foreach (array_unique([...$ids, ...$this->files->idsBefore($before)]) as $id) {
            $this->removeFileUnlessRow($id);
        }

        return $removed;
    }

    /**
     * @param list<string> $tokens
     *
     * @return list<string>
     */
    private function hashes(array $tokens): array
    {
        return array_map(static fn (string $token): string => hash('sha256', $token), $tokens);
    }

    /** An orphan is a file whose row is gone; a file with a row is never touched here. */
    private function removeFileUnlessRow(string $id): void
    {
        $exists = (int) $this->em->createQuery('SELECT COUNT(a.id) FROM ' . ContactAttachment::class . ' a WHERE a.id = :id')->setParameter('id', $id)->getSingleScalarResult();

        if (0 === $exists) {
            $this->files->remove($id);
        }
    }
}
