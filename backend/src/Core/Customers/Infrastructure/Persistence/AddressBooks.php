<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence;

use App\Core\Customers\Application\AddressStore;
use App\Core\Customers\Domain\Address;
use App\Core\Customers\Domain\Customer;
use App\Core\Identity\Application\AccountRecords;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;

final readonly class AddressBooks implements AddressStore, AccountRecords
{
    private const string ORDERED = 'SELECT id, postal FROM legacy_customer_address WHERE user_id = ? ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, created_at DESC, id DESC';
    private const array OWNER = [ParameterType::STRING];
    private const array PAIR = [ParameterType::STRING, ParameterType::STRING];

    public function __construct(private Connection $db)
    {
    }

    public function get(string $user): Customer
    {
        $row = $this->db->fetchAssociative('SELECT revision, default_id FROM legacy_customer WHERE user_id = ?', [$user], self::OWNER);

        return false === $row ? new Customer($user) : new Customer($user, $row['revision'], $row['default_id']);
    }

    public function find(string $user, string $id): ?Address
    {
        $row = $this->db->fetchAssociative('SELECT id, postal FROM legacy_customer_address WHERE user_id = ? AND id = ?', [$user, $id], self::PAIR);

        return false === $row ? null : $this->address($user, $row);
    }

    public function oldestOther(Customer $book): ?Address
    {
        $row = $this->db->fetchAssociative('SELECT id, postal FROM legacy_customer_address WHERE user_id = ? AND id <> ? ORDER BY created_at, id LIMIT 1', [$book->user, $book->default], self::PAIR);

        return false === $row ? null : $this->address($book->user, $row);
    }

    public function count(string $user): int
    {
        return (int) $this->db->fetchOne('SELECT COUNT(*) FROM legacy_customer_address WHERE user_id = ?', [$user], self::OWNER);
    }

    public function page(Customer $book, int $offset, int $size): array
    {
        $rows = $this->db->fetchAllAssociative(self::ORDERED . ' LIMIT ? OFFSET ?', [$book->user, $book->default, $size, $offset], [...self::PAIR, ParameterType::INTEGER, ParameterType::INTEGER]);

        return array_map(fn (array $row): array => $this->address($book->user, $row)->view($book->default), $rows);
    }

    public function save(Customer $book, string $action, Address $address, \DateTimeImmutable $now): void
    {
        $owner = ['user_id' => $book->user];
        $changes = ['revision' => $book->version, 'default_id' => $book->default];
        $types = ['user_id' => Types::STRING, 'revision' => Types::STRING, 'default_id' => Types::STRING, 'id' => Types::STRING, 'postal' => Types::JSON, 'created_at' => Types::DATETIME_IMMUTABLE];

        // Both references are immediate. Create the owner before its first address.
        if ('create' === $action && '' === $this->get($book->user)->version) {
            $this->db->insert('legacy_customer', $owner + ['revision' => $book->version], $types);
        }
        $key = $owner + ['id' => $address->id];
        $data = ['postal' => $address->postal];
        match ($action) {
            'create'  => $this->db->insert('legacy_customer_address', $key + $data + ['created_at' => $now], $types),
            'edit'    => $this->db->update('legacy_customer_address', $data, $key, $types),
            'remove'  => $this->db->delete('legacy_customer_address', $key, $types),
            'default' => null,
            default   => throw new \LogicException('Unknown address operation.'),
        };
        $this->db->update('legacy_customer', $changes, $owner, $types);
    }

    public function export(string $user): array
    {
        $book = $this->get($user);

        return '' === $book->version ? [] : ['customer' => ['addresses' => $this->addresses($book)]];
    }

    public function erase(string $user): void
    {
        foreach (['legacy_customer_address', 'legacy_customer'] as $table) {
            $this->db->delete($table, ['user_id' => $user], ['user_id' => Types::STRING]);
        }
    }

    /** @param array<string,mixed> $row */
    private function address(string $user, array $row): Address
    {
        return new Address($row['id'], $user, json_decode($row['postal'], true, 4, \JSON_THROW_ON_ERROR));
    }

    /** @return iterable<array<string,string|bool>> */
    private function addresses(Customer $book): iterable
    {
        foreach ($this->db->iterateAssociative(self::ORDERED, [$book->user, $book->default], self::PAIR) as $row) {
            yield $this->address($book->user, $row)->view($book->default);
        }
    }
}
