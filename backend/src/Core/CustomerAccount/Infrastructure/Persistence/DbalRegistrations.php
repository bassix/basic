<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Infrastructure\Persistence;

use App\Core\CustomerAccount\Application\ManageRegistrations;
use App\Core\CustomerAccount\Application\Registration;
use App\Core\CustomerAccount\Application\RegistrationMoved;
use App\Core\CustomerAccount\Application\Registrations;
use App\Core\CustomerAccount\Application\RegistrationStatus;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Application\FoldedText;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;

/**
 * `customer_registration` without ORM mapping, like the other tables of the person model. `pending_email` equals the
 * address while the registration is pending and is null otherwise; its unique index is the last guard of one pending
 * registration per address.
 */
final readonly class DbalRegistrations implements Registrations
{
    private const string TABLE = 'customer_registration';

    private const string SELECT = 'SELECT id, email, first_name, last_name, locale, status, generation, token_hash, expires_at, pending_since, created_at FROM ' . self::TABLE;

    private const array TYPES = [
        'generation'    => Types::INTEGER,
        'expires_at'    => Types::DATETIME_IMMUTABLE,
        'pending_since' => Types::DATETIME_IMMUTABLE,
        'created_at'    => Types::DATETIME_IMMUTABLE,
    ];

    public function __construct(private Connection $db)
    {
    }

    public function find(string $id): ?Registration
    {
        return $this->one(' WHERE id = ?', $id);
    }

    public function byTokenHash(string $hash): ?Registration
    {
        return $this->one(' WHERE token_hash = ?', $hash);
    }

    public function ofAddress(string $email): array
    {
        return array_map($this->of(...), $this->db->fetchAllAssociative(self::SELECT . ' WHERE email = ? ORDER BY pending_since DESC, id DESC', [$email]));
    }

    public function ofPerson(PersonId $person): array
    {
        return array_map($this->of(...), $this->db->fetchAllAssociative(self::SELECT . ' WHERE email = (SELECT email FROM customer_person WHERE id = ?) ORDER BY pending_since DESC, id DESC', [$person->value]));
    }

    public function store(Registration $next, ?Registration $before): void
    {
        $stored = $this->db->fetchOne('SELECT generation FROM ' . self::TABLE . ' WHERE id = ?', [$next->id]);
        $unchanged = $before instanceof Registration ? false !== $stored && (int) $stored === $before->generation : false === $stored;

        if (!$unchanged) {
            throw new RegistrationMoved('The registration changed in the meantime.');
        }

        try {
            if (!$before instanceof Registration) {
                $this->db->insert(self::TABLE, $this->values($next), self::TYPES);

                return;
            }
            $changed = $this->db->update(self::TABLE, $this->values($next), ['id' => $before->id, 'generation' => $before->generation], self::TYPES);
        } catch (UniqueConstraintViolationException $refused) {
            throw new RegistrationMoved('Another pending registration holds the address.', 0, $refused);
        }

        if (1 !== $changed) {
            throw new RegistrationMoved('The registration changed in the meantime.');
        }
    }

    public function remove(Registration $registration): void
    {
        if (1 !== $this->db->delete(self::TABLE, ['id' => $registration->id, 'generation' => $registration->generation], self::TYPES)) {
            throw new RegistrationMoved('The registration changed in the meantime.');
        }
    }

    public function count(): int
    {
        return (int) $this->db->fetchOne('SELECT COUNT(*) FROM ' . self::TABLE);
    }

    public function ids(): iterable
    {
        foreach ($this->db->iterateColumn('SELECT id FROM ' . self::TABLE . ' ORDER BY id') as $id) {
            yield (string) $id;
        }
    }

    public function pendingSince(\DateTimeImmutable $instant): array
    {
        return array_map(strval(...), $this->db->fetchFirstColumn(
            'SELECT id FROM ' . self::TABLE . ' WHERE status = ? AND pending_since <= ? ORDER BY pending_since, id',
            [RegistrationStatus::Pending->value, $instant],
            [ParameterType::STRING, Types::DATETIME_IMMUTABLE],
        ));
    }

    public function page(AdminListWindow $window, string $search, string $view, string $sort, string $direction): array
    {
        $where = [];
        $parameters = [];
        $spellings = FoldedText::spellings($search);

        if ('' !== $spellings[0]) {
            // The contract of the customer list: several spellings for SQLite, and first and last name together.
            $name = $this->db->getDatabasePlatform()->getConcatExpression("COALESCE(first_name, '')", "' '", "COALESCE(last_name, '')");
            $where[] = '(' . implode(' OR ', array_fill(0, \count($spellings), "LOWER(email) LIKE ? ESCAPE '!' OR LOWER(" . $name . ") LIKE ? ESCAPE '!'")) . ')';

            foreach ($spellings as $spelling) {
                array_push($parameters, ...array_fill(0, 2, '%' . strtr($spelling, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%'));
            }
        }
        $scope = [] === $where ? '' : ' WHERE ' . $where[0];
        $counts = ['pending' => 0, 'expired' => 0, 'trash' => 0];

        foreach ($this->db->fetchAllKeyValue('SELECT status, COUNT(*) AS total FROM ' . self::TABLE . $scope . ' GROUP BY status', $parameters) as $status => $total) {
            $counts[RegistrationStatus::from((string) $status)->value] = (int) $total;
        }
        $where[] = match ($view) {
            'pending' => "status = 'pending'",
            'expired' => "status = 'expired'",
            'trash'   => "status = 'trash'",
            default   => "status <> 'trash'",
        };
        $rows = $this->db->fetchAllAssociative(
            self::SELECT . ' WHERE ' . implode(' AND ', $where) . ' ORDER BY ' . (ManageRegistrations::ADDRESS === $sort ? $sort : 'pending_since') . ('desc' === $direction ? ' DESC' : ' ASC') . ', id ASC LIMIT ? OFFSET ?',
            [...$parameters, $window->size, ($window->page - 1) * $window->size],
            [...array_fill(0, \count($parameters), ParameterType::STRING), ParameterType::INTEGER, ParameterType::INTEGER],
        );

        return ['items' => array_map($this->of(...), $rows), 'counts' => ['all' => $counts['pending'] + $counts['expired']] + $counts];
    }

    private function one(string $condition, string $value): ?Registration
    {
        $row = $this->db->fetchAssociative(self::SELECT . $condition, [$value]);

        return false === $row ? null : $this->of($row);
    }

    /** @return array<string, mixed> */
    private function values(Registration $registration): array
    {
        return [
            'id'                         => $registration->id,
            ManageRegistrations::ADDRESS => $registration->email,
            'pending_email'              => RegistrationStatus::Pending === $registration->status ? $registration->email : null,
            'first_name'                 => $registration->firstName,
            'last_name'                  => $registration->lastName,
            'locale'                     => $registration->locale,
            'status'                     => $registration->status->value,
            'generation'                 => $registration->generation,
            'token_hash'                 => $registration->tokenHash,
            'expires_at'                 => $registration->expiresAt,
            'pending_since'              => $registration->pendingSince,
            'created_at'                 => $registration->createdAt,
        ];
    }

    /** @param array<string, mixed> $row */
    private function of(array $row): Registration
    {
        return new Registration(
            (string) $row['id'],
            (string) $row[ManageRegistrations::ADDRESS],
            null === $row['first_name'] ? null : (string) $row['first_name'],
            null === $row['last_name'] ? null : (string) $row['last_name'],
            (string) $row['locale'],
            RegistrationStatus::from((string) $row['status']),
            (int) $row['generation'],
            null === $row['token_hash'] ? null : (string) $row['token_hash'],
            $this->time($row['expires_at']),
            $this->time($row['pending_since']) ?? throw new \LogicException('A registration without the start of its days.'),
            $this->time($row['created_at']) ?? throw new \LogicException('A registration without a creation time.'),
        );
    }

    private function time(mixed $value): ?\DateTimeImmutable
    {
        $time = $this->db->convertToPHPValue($value, Types::DATETIME_IMMUTABLE);

        return $time instanceof \DateTimeImmutable ? $time : null;
    }
}
