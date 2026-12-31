<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineMailSuppressions implements MailSuppressions
{
    public function __construct(private EntityManagerInterface $em, private ClientKey $keys)
    {
    }

    /** Whether the address is blocked right now (a lifted entry no longer blocks). */
    public function isSuppressed(string $address): bool
    {
        $legacy = strtolower($address);
        $address = mb_strtolower(trim($address));

        return (int) $this->em->createQuery('SELECT COUNT(s.id) FROM ' . MailSuppression::class . ' s WHERE s.address IN (:addresses) AND s.liftedAt IS NULL')
            ->setParameter('addresses', array_values(array_unique([$address, $legacy, 'anonymized:' . $this->keys->emailKey('mail-suppression|' . $address)])), ArrayParameterType::STRING)->getSingleScalarResult() > 0;
    }

    public function add(MailSuppression $suppression): void
    {
        $this->em->persist($suppression);
        $this->em->flush();
    }

    public function active(int $limit, int $offset = 0): array
    {
        /** @var list<array{id:string,address:string,reason:string,statusCode:string,createdAt:\DateTimeImmutable}> $rows */
        $rows = $this->em->createQuery('SELECT s.id, s.address, s.reason, s.statusCode, s.createdAt FROM ' . MailSuppression::class . ' s WHERE s.liftedAt IS NULL ORDER BY s.createdAt DESC, s.id DESC')->setMaxResults($limit)->setFirstResult($offset)->getArrayResult();

        return array_map(static fn (array $row): array => ['id' => $row['id'], 'address' => str_starts_with($row['address'], 'anonymized:') || str_starts_with($row['address'], 'lifted:') ? null : $row['address'], 'reason' => $row['reason'], 'statusCode' => $row['statusCode'], 'createdAt' => $row['createdAt']->format(DATE_ATOM)], $rows);
    }

    public function named(): array
    {
        /** @var list<array{id: string, address: string}> $rows */
        $rows = $this->em->createQuery('SELECT s.id, s.address FROM ' . MailSuppression::class . ' s WHERE s.address NOT LIKE :keyed AND s.address NOT LIKE :lifted ORDER BY s.id')
            ->setParameter('keyed', 'anonymized:%', Types::STRING)->setParameter('lifted', 'lifted:%', Types::STRING)->getArrayResult();

        return array_column($rows, 'address', 'id');
    }

    public function unlinkLifted(string $address): void
    {
        $this->em->createQuery('UPDATE ' . MailSuppression::class . " s SET s.address = CONCAT('lifted:', s.id) WHERE s.address = :address AND s.liftedAt IS NOT NULL")
            ->setParameter('address', $address, Types::STRING)->execute();
    }

    public function countActive(): int
    {
        return (int) $this->em->createQuery('SELECT COUNT(s.id) FROM ' . MailSuppression::class . ' s WHERE s.liftedAt IS NULL')->getSingleScalarResult();
    }

    public function lift(string $id, string $actor, \DateTimeImmutable $at): bool
    {
        // Decide from the locked database row, not a managed snapshot: erasure may have just replaced its address.
        // Keep the actor/id audit while dropping the keyed identity as soon as its suppression purpose ends.
        return $this->em->createQuery('UPDATE ' . MailSuppression::class . ' s SET s.address = CASE WHEN s.address LIKE :retained THEN :unlinked ELSE s.address END, s.liftedAt = :at, s.liftedBy = :actor WHERE s.id = :id AND s.liftedAt IS NULL')
            ->setParameter('retained', 'anonymized:%', Types::STRING)->setParameter('unlinked', 'lifted:' . $id, Types::STRING)
            ->setParameter('at', $at, Types::DATETIME_IMMUTABLE)->setParameter('actor', mb_substr($actor, 0, 64), Types::STRING)
            ->setParameter('id', $id, Types::STRING)->execute() > 0;
    }
}
