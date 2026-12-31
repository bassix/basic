<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence\Person;

use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Domain\Person\Person;
use Doctrine\DBAL\Connection;

/**
 * The rules between customers, persons and what belongs to them (plan 31, R-31-61, R-31-111, R-31-112, R-31-115, R-31-119), for
 * the whole database at once. The use cases keep them one customer at a time; rows that come from elsewhere are checked here.
 *
 * The number register also includes retired numbers without an owner.
 */
final readonly class CustomerRules
{
    private const array RULES = [
        'A customer has a number'                                   => "SELECT c.id FROM customer c WHERE NOT EXISTS (SELECT 1 FROM customer_number n WHERE n.origin = 'record' AND n.owner_id = c.id)",
        'A live number belongs to an existing customer'             => "SELECT n.owner_id FROM customer_number n WHERE n.origin = 'record' AND NOT EXISTS (SELECT 1 FROM customer c WHERE c.id = n.owner_id)",
        'A correction belongs to a customer and two issued numbers' => "SELECT h.owner_id FROM customer_number_change h WHERE h.origin = 'record' AND (NOT EXISTS (SELECT 1 FROM customer c WHERE c.id = h.owner_id) OR NOT EXISTS (SELECT 1 FROM customer_number n WHERE n.issued = h.previous_number AND n.origin IS NULL) OR NOT EXISTS (SELECT 1 FROM customer_number n WHERE n.issued = h.next_number AND (n.origin IS NULL OR (n.origin = 'record' AND n.owner_id = h.owner_id))))",

        'A company has at most 50 persons'           => 'SELECT customer_id FROM customer_person GROUP BY customer_id HAVING COUNT(*) > ' . Person::LIMIT,
        'A customer has at most 100 contact details' => 'SELECT customer_id FROM customer_contact GROUP BY customer_id HAVING COUNT(*) > ' . ContactDetail::LIMIT,
        'A private customer has exactly one person'  => "SELECT c.id FROM customer c WHERE c.kind = 'person' AND (SELECT COUNT(*) FROM customer_person p WHERE p.customer_id = c.id) <> 1",

        'The main person belongs to the customer, and only a company without a person has none' => 'SELECT c.id FROM customer c'
            . ' WHERE (c.main_person_id IS NULL AND EXISTS (SELECT 1 FROM customer_person p WHERE p.customer_id = c.id))'
            . ' OR (c.main_person_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM customer_person p WHERE p.id = c.main_person_id AND p.customer_id = c.id))',

        'A person belongs to a customer' => 'SELECT p.id FROM customer_person p WHERE NOT EXISTS (SELECT 1 FROM customer c WHERE c.id = p.customer_id)',

        'An account belongs to a person' => 'SELECT a.id FROM customer_account a WHERE NOT EXISTS (SELECT 1 FROM customer_person p WHERE p.id = a.person_id)',

        'A contact detail belongs to a customer, and names a person only of that one' => 'SELECT d.id FROM customer_contact d'
            . ' WHERE NOT EXISTS (SELECT 1 FROM customer c WHERE c.id = d.customer_id)'
            . ' OR (d.person_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM customer_person p WHERE p.id = d.person_id AND p.customer_id = d.customer_id))',

        'An address belongs to a customer' => 'SELECT a.id FROM customer_address a WHERE NOT EXISTS (SELECT 1 FROM customer c WHERE c.id = a.customer_id)',

        'A default address is in the address book of the customer' => 'SELECT c.id FROM customer c'
            . ' WHERE (c.default_billing_address_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM customer_address a WHERE a.id = c.default_billing_address_id AND a.customer_id = c.id))'
            . ' OR (c.default_shipping_address_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM customer_address a WHERE a.id = c.default_shipping_address_id AND a.customer_id = c.id))',
    ];

    public function __construct(private Connection $db)
    {
    }

    /** @return array<string, list<string>> ids by the rule they break */
    public function broken(): array
    {
        return array_filter(array_map(fn (string $sql): array => array_map(strval(...), $this->db->fetchFirstColumn($sql . ' ORDER BY 1')), self::RULES));
    }
}
