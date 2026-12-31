<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use App\Core\Shared\Application\CustomerFilter;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;

/** Match against live addresses inside each query. Only a person's address can identify a customer in reverse. */
final class CustomerMatch
{
    public static function dql(string $field, CustomerFilter $filter): string
    {
        return 'CUSTOMER_MATCH(' . $field . ', :customer' . (null === $filter->member ? '' : ', :member') . ') = 1';
    }

    /** @param (callable(): string)|null $member Each positional occurrence needs its own binding in the ORM. */
    public static function condition(Connection $db, string $column, string $customer, ?callable $member): string
    {
        $email = self::normalized($db, $column);
        $person = null === $member ? '' : ' AND cp.id = ' . $member();
        $contact = null === $member ? '' : ' AND cc.id = ' . $member();

        return "EXISTS (SELECT 1 FROM customer cu WHERE cu.id = $customer AND cu.status <> 'trash' AND cu.trashed_at IS NULL
            AND (EXISTS (SELECT 1 FROM customer_person cp WHERE cp.customer_id = cu.id$person AND cp.email = $email)
              OR EXISTS (SELECT 1 FROM customer_contact cc WHERE cc.customer_id = cu.id$contact AND cc.kind = 'email' AND cc.value = $email)))";
    }

    /**
     * @param literal-string $source a single column named email, restricted to the requested record
     *
     * @return array{id: string, company: ?string, first: ?string, last: ?string, mainAddress: ?string}|null
     */
    public static function owner(Connection $db, string $source, string $id): ?array
    {
        $row = $db->fetchAssociative(
            'SELECT cu.id, cu.company_name, main.first_name, main.last_name, main.email AS main_email FROM (' . $source . ') record_source
             JOIN customer_person cp ON cp.email = ' . self::normalized($db, 'record_source.email') . "
             JOIN customer cu ON cu.id = cp.customer_id AND cu.status <> 'trash' AND cu.trashed_at IS NULL
             LEFT JOIN customer_person main ON main.id = cu.main_person_id AND main.customer_id = cu.id",
            [$id],
            [ParameterType::STRING],
        );

        return false === $row ? null : ['id' => $row['id'], 'company' => $row['company_name'], 'first' => $row['first_name'], 'last' => $row['last_name'], 'mainAddress' => $row['main_email']];
    }

    private static function normalized(Connection $db, string $column): string
    {
        // As in AddressMatch, a MariaDB accent insensitive collation must not identify a different person.
        return 'LOWER(' . $column . ')' . ($db->getDatabasePlatform() instanceof AbstractMySQLPlatform ? ' COLLATE utf8mb4_bin' : '');
    }
}
