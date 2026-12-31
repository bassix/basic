<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence\Person;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonAddresses;
use App\Core\Customers\Domain\Person\PersonAddress;
use App\Core\Customers\Domain\Person\PersonBook;
use App\Core\Customers\Domain\Person\PostalAddress;
use App\Core\Customers\Domain\Person\Source;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;

/** DBAL, like the tables of the person (decision D1 of #2506). Every statement names the customer (R-31-61). */
final readonly class DbalPersonAddresses implements PersonAddresses
{
    private const array TYPES = [
        'id'          => Types::STRING,
        'customer_id' => Types::STRING,
        'source'      => Types::STRING,
        'shared_at'   => Types::DATETIME_IMMUTABLE,
        'created_at'  => Types::DATETIME_IMMUTABLE,
        'updated_at'  => Types::DATETIME_IMMUTABLE,
        'postal'      => Types::JSON,
    ];

    public function __construct(private Connection $db)
    {
    }

    public function book(CustomerId $customer): PersonBook
    {
        $pointers = $this->db->fetchAssociative('SELECT default_billing_address_id, default_shipping_address_id FROM customer WHERE id = ?', [$customer->value], [ParameterType::STRING]);
        $rows = $this->db->fetchAllAssociative('SELECT id, customer_id, source, shared_at, created_at, updated_at, postal FROM customer_address WHERE customer_id = ? ORDER BY created_at, id', [$customer->value], [ParameterType::STRING]);

        return new PersonBook(
            array_map($this->address(...), $rows),
            false === $pointers ? null : $pointers['default_billing_address_id'],
            false === $pointers ? null : $pointers['default_shipping_address_id'],
        );
    }

    public function add(PersonAddress $address): void
    {
        $this->db->insert('customer_address', $this->values($address), self::TYPES);
    }

    public function update(PersonAddress $address): void
    {
        $this->db->update('customer_address', $this->values($address), ['id' => $address->id, 'customer_id' => $address->customerId], self::TYPES);
    }

    public function remove(CustomerId $customer, string $id): void
    {
        $this->db->executeStatement('DELETE FROM customer_address WHERE id = ? AND customer_id = ?', [$id, $customer->value], [ParameterType::STRING, ParameterType::STRING]);
    }

    public function point(CustomerId $customer, ?string $billing, ?string $shipping): void
    {
        $this->db->update(
            'customer',
            ['default_billing_address_id' => $billing, 'default_shipping_address_id' => $shipping],
            ['id' => $customer->value],
            ['default_billing_address_id' => Types::STRING, 'default_shipping_address_id' => Types::STRING, 'id' => Types::STRING],
        );
    }

    /** @return array<string, mixed> */
    private function values(PersonAddress $address): array
    {
        return [
            'id'          => $address->id,
            'customer_id' => $address->customerId,
            'source'      => $address->source->value,
            'shared_at'   => $address->sharedAt,
            'created_at'  => $address->createdAt,
            'updated_at'  => $address->updatedAt,
            'postal'      => $address->postal->values(),
        ];
    }

    /** @param array<string, mixed> $row */
    private function address(array $row): PersonAddress
    {
        $postal = $this->db->convertToPHPValue($row['postal'], Types::JSON);

        return new PersonAddress(
            (string) $row['id'],
            (string) $row['customer_id'],
            Source::from((string) $row['source']),
            $this->time($row['shared_at']),
            PostalAddress::of(\is_array($postal) ? $postal : []),
            $this->time($row['created_at']) ?? throw new \LogicException('An address without a creation time.'),
            $this->time($row['updated_at']) ?? throw new \LogicException('An address without a change time.'),
        );
    }

    private function time(mixed $value): ?\DateTimeImmutable
    {
        $time = $this->db->convertToPHPValue($value, Types::DATETIME_IMMUTABLE);

        return $time instanceof \DateTimeImmutable ? $time : null;
    }
}
