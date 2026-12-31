<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Scheduler;

use App\Core\Mail\Application\DrainMailContentErasures;
use App\Core\Mail\Application\MailContentErasures;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailDeliveryReport;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/** Content is private for at most 90 days; metadata survives at most 365 days. Bounded work per daily run. */
#[AsPeriodicTask(frequency: '1 day', schedule: 'default')]
final readonly class RetainMailRecords
{
    public const int CONTENT_DAYS = 90;
    public const int METADATA_DAYS = 365;
    private const int BATCH = 1000;

    public function __construct(private EntityManagerInterface $em, private MailContentErasures $erasures, private DrainMailContentErasures $cleaner, private Transaction $transaction, private Clock $clock, private LoggerInterface $logger)
    {
    }

    public function __invoke(): int
    {
        $now = $this->clock->now();

        $count = $this->transaction->runWriting(function () use ($now): int {
            /** @var list<MailIntent> $content */
            $content = $this->em->createQuery('SELECT i FROM ' . MailIntent::class . ' i WHERE i.createdAt < :before AND i.contentPrunedAt IS NULL ORDER BY i.createdAt ASC')
                ->setParameter('before', $now->modify('-' . self::CONTENT_DAYS . ' days'))->setMaxResults(self::BATCH)->getResult();

            /** @var list<MailIntent> $old */
            $old = $this->em->createQuery('SELECT i FROM ' . MailIntent::class . ' i WHERE i.createdAt < :before ORDER BY i.createdAt ASC')
                ->setParameter('before', $now->modify('-' . self::METADATA_DAYS . ' days'))->setMaxResults(self::BATCH)->getResult();
            $erase = [];

            foreach (array_merge($content, $old) as $intent) {
                $erase[$intent->id] = $intent;
            }

            if ([] !== $erase) {
                $ids = array_keys($erase);
                $this->transaction->afterCommit(function () use ($ids): void {
                    $this->cleaner->drainIds($ids);
                });

                foreach ($erase as $intent) {
                    $this->erasures->enqueue($intent);
                }
            }

            foreach ($content as $intent) {
                $this->em->createQuery('UPDATE ' . MailArchive::class . ' a SET a.status = :skipped, a.failureReason = :expired, a.claimedAt = NULL, a.claimedBy = NULL WHERE a.id = :id AND a.status NOT IN (:final)')
                    ->setParameter('skipped', 'skipped')->setParameter('expired', 'content_retention')->setParameter('id', $intent->id)->setParameter('final', ['stored', 'skipped'])->execute();
                $this->em->createQuery('UPDATE ' . MailIntent::class . ' i SET i.snapshotPath = NULL, i.snapshotSha256 = NULL, i.snapshotSidecarSha256 = NULL, i.snapshotSize = NULL, i.subject = NULL, i.recipientName = NULL, i.payload = NULL, i.contentPrunedAt = :now, i.status = CASE WHEN i.status = :queued OR i.status = :sending THEN :cancelled ELSE i.status END, i.claimedAt = NULL, i.claimedBy = NULL WHERE i.id = :id')
                    ->setParameter('now', $now)->setParameter('queued', MailIntentStatus::Queued)->setParameter('sending', MailIntentStatus::Sending)->setParameter('cancelled', MailIntentStatus::Cancelled)->setParameter('id', $intent->id)->execute();
                $this->em->detach($intent);
            }

            $oldIds = array_map(static fn (MailIntent $intent): string => $intent->id, $old);

            // Reports carry the recipient address: they follow the metadata lifetime even when their intent is gone already.
            $this->em->createQuery('DELETE FROM ' . MailDeliveryReport::class . ' r WHERE r.receivedAt < :before')->setParameter('before', $now->modify('-' . self::METADATA_DAYS . ' days'))->execute();

            if ([] !== $oldIds) {
                $this->em->createQuery('DELETE FROM ' . MailDeliveryReport::class . ' r WHERE r.intentId IN (:ids)')->setParameter('ids', $oldIds)->execute();
                $this->em->createQuery('DELETE FROM ' . MailEvent::class . ' e WHERE e.intentId IN (:ids)')->setParameter('ids', $oldIds)->execute();
                $this->em->createQuery('DELETE FROM ' . MailArchive::class . ' a WHERE a.id IN (:ids)')->setParameter('ids', $oldIds)->execute();
                $this->em->createQuery('DELETE FROM ' . MailIntent::class . ' i WHERE i.id IN (:ids)')->setParameter('ids', $oldIds)->execute();
            }

            return \count($content) + \count($oldIds);
        });
        $this->logger->info('Mail retention applied.', ['count' => $count]);

        return $count;
    }
}
