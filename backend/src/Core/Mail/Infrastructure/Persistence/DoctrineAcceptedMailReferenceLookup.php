<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\AcceptedMailReference;
use App\Core\Mail\Application\AcceptedMailReferenceLookup;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Shared\Application\MailConfiguration;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineAcceptedMailReferenceLookup implements AcceptedMailReferenceLookup
{
    public function __construct(private EntityManagerInterface $em, private MailSnapshotStore $snapshots)
    {
    }

    /** @param non-empty-list<string> $kinds */
    public function byMessageId(string $messageId, array $kinds): ?AcceptedMailReference
    {
        if (!mb_check_encoding($messageId, 'UTF-8') || mb_strlen($messageId) > 255 || 1 !== preg_match('/^<[^<>\x00-\x20\x7f]+>$/D', $messageId)) {
            return null;
        }
        $intent = $this->em->createQuery('SELECT i FROM ' . MailIntent::class . ' i WHERE i.messageId = :messageId AND i.status = :accepted AND i.occasion IN (:kinds) AND i.address NOT LIKE :erased')
            ->setParameter('messageId', $messageId)->setParameter('accepted', MailIntentStatus::Accepted)
            ->setParameter('kinds', $kinds)
            ->setParameter('erased', 'anonymized:%')->setMaxResults(1)->getOneOrNullResult();

        if (!$intent instanceof MailIntent || !$intent->acceptedAt() instanceof \DateTimeImmutable) {
            return null;
        }

        if ($intent->contentPrunedAt() instanceof \DateTimeImmutable) {
            return new AcceptedMailReference($intent->occasion, $intent->recordId, $intent->address, $intent->role, $intent->acceptedAt(), [], true);
        }

        try {
            $headers = imap_rfc822_parse_headers($this->snapshots->preview($intent)['headers'] . "\r\n\r\n");
        } catch (\RuntimeException) {
            return new AcceptedMailReference($intent->occasion, $intent->recordId, $intent->address, $intent->role, $intent->acceptedAt(), []);
        }
        $addresses = [];
        $candidates = \is_array($headers->reply_to ?? null) && [] !== $headers->reply_to ? $headers->reply_to : ($headers->from ?? []);

        foreach ($candidates as $candidate) {
            if (!\is_object($candidate) || !\is_string($candidate->mailbox ?? null) || !\is_string($candidate->host ?? null)) {
                continue;
            }
            $address = strtolower($candidate->mailbox . '@' . $candidate->host);

            if (MailConfiguration::isAddress($address)) {
                $addresses[$address] = true;
            }
        }

        return new AcceptedMailReference($intent->occasion, $intent->recordId, $intent->address, $intent->role, $intent->acceptedAt(), array_keys($addresses));
    }
}
