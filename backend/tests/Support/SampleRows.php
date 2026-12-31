<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Infrastructure\Records\CarriedTables;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Uid\Uuid;

/** A row with a value in every column of any table, so a test names only what it is about. */
trait SampleRows
{
    /** With a number every whole number, time and JSON text of a sample is another one, so a value can be found again. */
    private static ?int $number = null;

    /**
     * @param non-empty-string                    $table
     * @param array<string, bool|int|string|null> $values
     *
     * @return array<string, bool|int|string|null>
     */
    private static function sample(Connection $db, string $table, array $values = []): array
    {
        $row = $types = [];
        // SQLite stores JSON as text; the declaration still knows it.
        $declared = self::getContainer()->get(CarriedTables::class)->tables()[$table]->columns ?? [];

        foreach (self::columnsOf($db, $table) as $name => $column) {
            if (str_ends_with($name, '_generated')) {
                continue;
            }
            $type = $declared[$name] ?? match ($column->getTypeName()) {
                Types::BOOLEAN                                     => RecordTable::BOOL,
                Types::INTEGER, Types::SMALLINT, Types::BIGINT     => RecordTable::INT,
                Types::DATETIME_MUTABLE, Types::DATETIME_IMMUTABLE => RecordTable::TIME,
                Types::JSON                                        => RecordTable::JSON,
                default                                            => RecordTable::TEXT,
            };
            $row[$name] = \array_key_exists($name, $values) ? $values[$name] : match ($type) {
                RecordTable::BOOL => true,
                RecordTable::INT  => null === self::$number ? 7 : ++self::$number,
                RecordTable::TIME => null === self::$number ? '2031-03-01 10:00:00' : date('Y-m-d H:i:s', 1_930_000_000 + 60 * ++self::$number),
                // Key order and the empty list show that the stored text travels, not a decoded value.
                RecordTable::JSON => '{"b":' . (null === self::$number ? 1 : ++self::$number) . ',"a":[]}',
                default           => 36 === $column->getLength() ? Uuid::v7()->toRfc4122() : substr(bin2hex(random_bytes(20)), 0, min(40, $column->getLength() ?? 40)),
            };
            $types[$db->quoteSingleIdentifier($name)] = match (true) {
                \is_bool($row[$name]) => ParameterType::BOOLEAN,
                \is_int($row[$name])  => ParameterType::INTEGER,
                default               => ParameterType::STRING,
            };
        }
        $db->insert($db->quoteSingleIdentifier($table), array_combine(array_map($db->quoteSingleIdentifier(...), array_keys($row)), $row), $types);

        return $row;
    }

    /**
     * A private customer of staff with one person, every other column filled as above.
     *
     * @param array<string, bool|int|string|null> $person
     * @param array<string, bool|int|string|null> $customer
     *
     * @return array{customer: string, person: string}
     */
    private static function customerSample(string $email, string $status = 'active', array $person = [], array $customer = []): array
    {
        $db = self::getContainer()->get(Connection::class);
        $ids = ['customer' => (string) ($customer['id'] ?? Uuid::v7()->toRfc4122()), 'person' => (string) ($person['id'] ?? Uuid::v7()->toRfc4122())];
        self::sample($db, 'customer', $customer + [
            'id'                         => $ids['customer'], 'kind' => 'person', 'company_name' => null, 'vat_id' => null, 'source' => 'staff', 'status' => $status,
            'trashed_at'                 => 'trash' === $status ? '2031-03-01 10:00:00' : null, 'main_person_id' => null,
            'default_billing_address_id' => null, 'default_shipping_address_id' => null,
        ]);
        self::sample($db, 'customer_person', $person + ['id' => $ids['person'], 'customer_id' => $ids['customer'], 'email' => $email, 'locale' => 'en', 'profile_source' => 'staff', 'held_since' => null]);
        $db->update('customer', ['main_person_id' => $ids['person']], ['id' => $ids['customer']]);

        return $ids;
    }

    /**
     * @param non-empty-string $table
     *
     * @return array<string, Column>
     */
    private static function columnsOf(Connection $db, string $table): array
    {
        $configuration = $db->getConfiguration();
        $filter = $configuration->getSchemaAssetsFilter();
        $configuration->setSchemaAssetsFilter(static fn (): bool => true);

        try {
            $columns = [];

            foreach ($db->createSchemaManager()->introspectTableByUnquotedName($table)->getColumns() as $column) {
                $columns[$column->getObjectName()->getIdentifier()->getValue()] = $column;
            }

            return $columns;
        } finally {
            $configuration->setSchemaAssetsFilter($filter);
        }
    }
}
