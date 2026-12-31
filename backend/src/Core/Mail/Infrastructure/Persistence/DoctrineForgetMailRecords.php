<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\DrainMailContentErasures;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailContentErasures;
use App\Core\Mail\Application\NameBlockedAddresses;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailDeliveryReport;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Transaction;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineForgetMailRecords implements ForgetMailRecords
{
    /** Mails to a person. Every other role writes to an address of the site, whose block says nothing about a person. */
    private const array TO_A_PERSON = ['customer', 'staff', 'visitor'];

    public function __construct(private EntityManagerInterface $em, private MailContentErasures $erasures, private DrainMailContentErasures $cleaner, private Transaction $transaction, private ClientKey $keys, private NameBlockedAddresses $names)
    {
    }

    public function forgetAddressesWithoutReason(array $addresses): void
    {
        $forms = array_map(static fn (string $address): array => [mb_strtolower(trim($address)), strtolower($address)], $addresses);

        // Hardly any record has a blocked address, and only a blocked one is worth the question to every area.
        /** @var list<string> $blocked */
        $blocked = [] === $forms ? [] : $this->em->createQuery('SELECT DISTINCT s.address FROM ' . MailSuppression::class . ' s WHERE s.address IN (:addresses)')
            ->setParameter('addresses', array_values(array_unique(array_merge(...$forms))), ArrayParameterType::STRING)->getSingleColumnResult();

        foreach ([] === $blocked ? [] : $this->names->withoutReason($blocked) as $address) {
            $this->forgetAddress($address);
        }
    }

    public function finishPendingErasures(): void
    {
        $this->cleaner->drainAll();
    }

    public function forgetAccount(string $accountId, bool $filesNow = true): void
    {
        $rows = $this->em->getConnection()->fetchAllAssociative(
            'SELECT DISTINCT occasion, record_id FROM mail_intent WHERE account_owner_id = ?',
            [$accountId],
            [Types::STRING],
        );

        foreach ($rows as $row) {
            $occasion = $row['occasion'];
            $recordId = $row['record_id'];

            if (!is_string($occasion) || !is_string($recordId)) {
                throw new \LogicException('Invalid account mail metadata.');
            }
            $this->forget($occasion, [$recordId], filesNow: $filesNow);
        }
    }

    public function forget(string $occasion, array $recordIds, bool $keepRecipient = false, bool $filesNow = true): void
    {
        /** @var list<string> $ids */
        $ids = [];
        $addresses = [];
        // Register before any database mutation: a caller outside a managed transaction fails before changing rows.
        // The durable jobs below survive a crash between commit and this best-effort immediate drain.
        $this->transaction->afterCommit(function () use (&$ids, $filesNow): void {
            if ($filesNow && [] !== $ids) {
                $this->cleaner->drainIds($ids);
            }
        });

        foreach ($recordIds as $recordId) {
            /** @var list<MailIntent> $intents */
            $intents = $this->em->createQuery('SELECT i FROM ' . MailIntent::class . ' i WHERE i.occasion = :occasion AND i.recordId = :record')
                ->setParameter('occasion', $occasion)->setParameter('record', $recordId)->getResult();

            foreach ($intents as $intent) {
                $this->erasures->enqueue($intent);
                $ids[] = $intent->id;

                if (\in_array($intent->role, self::TO_A_PERSON, true)) {
                    $addresses[$intent->address] = true;
                }
                $this->em->createQuery('UPDATE ' . MailArchive::class . ' a SET a.status = :skipped, a.failureReason = :erased, a.claimedAt = NULL, a.claimedBy = NULL WHERE a.id = :id AND a.status NOT IN (:final)')
                    ->setParameter('skipped', 'skipped')->setParameter('erased', 'source_erased')->setParameter('id', $intent->id)->setParameter('final', ['stored', 'skipped'])->execute();
                $this->em->createQuery('DELETE FROM ' . MailEvent::class . ' e WHERE e.intentId = :id')->setParameter('id', $intent->id)->execute();
                $this->em->createQuery('DELETE FROM ' . MailDeliveryReport::class . ' r WHERE r.intentId = :id')->setParameter('id', $intent->id)->execute();
            }
            $update = $this->em->createQuery('UPDATE ' . MailIntent::class . ' i SET ' . ($keepRecipient ? '' : 'i.address = :anonymous, ') . 'i.payload = NULL, i.subject = NULL, i.recipientName = NULL, i.snapshotPath = NULL, i.snapshotSha256 = NULL, i.snapshotSidecarSha256 = NULL, i.snapshotSize = NULL, i.status = CASE WHEN i.status = :queued OR i.status = :sending THEN :cancelled ELSE i.status END, i.claimedAt = NULL, i.claimedBy = NULL WHERE i.occasion = :occasion AND i.recordId = :record')
                ->setParameter('queued', MailIntentStatus::Queued)->setParameter('sending', MailIntentStatus::Sending)->setParameter('cancelled', MailIntentStatus::Cancelled)
                ->setParameter('occasion', $occasion)->setParameter('record', $recordId);

            if (!$keepRecipient) {
                $update->setParameter('anonymous', 'anonymized:' . hash('sha256', $occasion . ':' . $recordId));
            }
            $update->execute();
        }

        // Often only these mails still knew the address: a former one, one that was never confirmed (#2827), or the one of a
        // visitor. Asked after they are emptied, so that they are no reason themselves; a recipient who stays is one.
        $this->forgetAddressesWithoutReason(array_map(strval(...), array_keys($addresses)));
        // Database references and durable jobs commit together. The callback is discarded on rollback; the minute
        // cleaner and restore CLI recover a missed or failed callback without a source or MailIntent row.
        // Keep non-personal audit/budget metadata; queued envelopes cannot reclaim cancelled intents.
    }

    /** Only after the question whether anybody still has the address: nobody outside can skip it (#2848). */
    private function forgetAddress(string $address): void
    {
        $legacy = strtolower($address);
        $address = mb_strtolower(trim($address));
        // Keep the delivery prohibition, not the erased address. The namespace cannot be a valid mailbox; the existing
        // keyed address helper keeps the retained identifier pseudonymous. Lifted history need not survive.
        $key = 'anonymized:' . $this->keys->emailKey('mail-suppression|' . $address);
        $addresses = array_values(array_unique([$address, $legacy, $key]));
        $this->em->createQuery('UPDATE ' . MailSuppression::class . ' s SET s.address = :key WHERE s.address IN (:addresses) AND s.liftedAt IS NULL')
            ->setParameter('key', $key, Types::STRING)->setParameter('addresses', $addresses, ArrayParameterType::STRING)->execute();
        // Run after the update: a lift between the statements must not leave lifted plaintext behind.
        $this->em->createQuery('DELETE FROM ' . MailSuppression::class . ' s WHERE s.address IN (:addresses) AND s.liftedAt IS NOT NULL')->setParameter('addresses', $addresses, ArrayParameterType::STRING)->execute();
    }
}
