<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence\Person;

use App\Core\Customers\Domain\Person\CustomerName;
use App\Core\Shared\Application\PaletteSource;
use App\Core\Shared\Application\TelephoneDigits;
use App\Core\Shared\Infrastructure\Persistence\PaletteFilter;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;

/** One permission and search scope for both customer owners. */
final readonly class PersonPalette implements PaletteSource
{
    public const string SCOPE = 'customers';

    public function __construct(private Connection $db, private \App\Core\Shared\Application\ModuleGate $modules)
    {
    }

    public function scopes(string $model): array
    {
        return [self::SCOPE => ['module' => ModuleRegistry::CUSTOMERS, 'permission' => 'customers.read']];
    }

    public function candidates(string $scope, string $needle): iterable
    {
        $suffix = $this->modules->isAvailable(ModuleRegistry::CUSTOMER_ACCOUNT) ? '' : '?owner=record';
        $legacy = 'SELECT id, display_name, email AS mailbox, profiles, n.issued FROM app_user JOIN customer_number n ON n.origin = \'legacy\' AND n.owner_id = app_user.id WHERE status <> \'trash\' AND CONCAT(\'\', profiles) LIKE \'%"ROLE_CUSTOMER"%\'';

        $rows = DirectoryRead::rows($this->db, fn (): array => iterator_to_array(PaletteFilter::rows($this->db, $legacy, ['display_name', 'app_user.email', 'n.issued'], $needle, 'id'), false));

        foreach ($rows as $row) {
            if (\in_array('ROLE_CUSTOMER', json_decode($row['profiles'], true, flags: JSON_THROW_ON_ERROR), true)) {
                yield 'legacy:' . $row['id'] => [
                    'title' => '' !== (string) $row['display_name'] ? $row['display_name'] : $row['mailbox'],
                    'meta'  => str_contains(strtolower($row['issued']), strtolower($needle)) ? $row['issued'] : ('' !== (string) $row['display_name'] ? $row['mailbox'] : ''),
                    'kind'  => self::SCOPE,
                    'route' => '/customers/legacy/' . $row['id'],
                ];
            }
        }
        // The name as the result shows it, first and last name together: "Ada Lovelace" is in neither column alone. On MariaDB
        // addresses and contact details compare byte for byte, and names in one column with them would do so too.
        [$whole, $term] = $this->db->getDatabasePlatform() instanceof AbstractMySQLPlatform
            ? ["CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, ''))", 't.term COLLATE utf8mb4_unicode_ci']
            : ["COALESCE(first_name, '') || ' ' || COALESCE(last_name, '')", 't.term'];
        // Everything a customer is found by (plan 31, R-31-141): each person and each contact detail too, not only the main person.
        $terms = 'SELECT id AS customer_id, company_name AS term FROM customer UNION ALL SELECT id, vat_id FROM customer'
            . " UNION ALL SELECT owner_id, issued FROM customer_number WHERE origin = 'record'"
            . ' UNION ALL SELECT customer_id, ' . $whole . ' FROM customer_person UNION ALL SELECT customer_id, email FROM customer_person';
        $digits = TelephoneDigits::needle($needle);

        if (null === $digits) {
            $terms .= ' UNION ALL SELECT customer_id, value FROM customer_contact';
        } else {
            $terms = 'SELECT ordinary.*, NULL AS telephone FROM (' . $terms . ') ordinary'
                . ' UNION ALL SELECT sc.customer_id, sc.value, CASE WHEN sc.kind IN (\'phone\', \'mobile\', \'fax\') THEN ' . TelephoneFilter::digits() . ' END FROM customer_contact sc';
        }
        $extra = null === $digits ? '' : ', t.telephone';
        $sql = 'SELECT c.id, c.company_name, p.first_name, p.last_name, p.email AS contact_address, t.term' . $extra . ' FROM customer c'
            . ' LEFT JOIN customer_person p ON p.id = c.main_person_id AND p.customer_id = c.id JOIN (' . $terms . ") t ON t.customer_id = c.id WHERE c.status <> 'trash'";

        // The filter stops after 50 rows. The first match of every customer comes before the second of any, so that one with many
        // matching contact details takes no other's place.
        $rows = DirectoryRead::rows($this->db, fn (): array => iterator_to_array(PaletteFilter::rows($this->db, $sql, [$term], $needle, 'ROW_NUMBER() OVER (PARTITION BY c.id ORDER BY t.term), c.id', null === $digits ? null : TelephoneFilter::match('t.telephone', 't.term', $digits, $needle)), false));

        foreach ($rows as $row) {
            $title = CustomerName::of($row['company_name'], $row['first_name'], $row['last_name'], $row['contact_address']);
            $address = (string) $row['contact_address'];

            // The palette takes the first of a customer in which the words stand: usually name and address, else what was found.
            foreach ([$title === $address ? '' : $address, (string) $row['term']] as $meta) {
                $hit = ['title' => $title, 'meta' => $meta, 'kind' => self::SCOPE, 'route' => '/customers/' . $row['id'] . $suffix];

                if ($meta === $row['term'] && isset($row['telephone'])) {
                    $hit['telephone'] = (string) $row['telephone'];
                }

                yield $row['id'] => $hit;
            }
        }
    }
}
