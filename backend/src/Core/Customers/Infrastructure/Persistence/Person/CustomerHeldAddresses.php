<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence\Person;

use App\Core\Mail\Application\HeldAddresses;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;

/** The persons of the customers and the contact details of the kind e-mail (plan 31, R-31-136), also of customers in the trash. */
final readonly class CustomerHeldAddresses implements HeldAddresses
{
    public function __construct(private Connection $db)
    {
    }

    public function held(array $addresses): array
    {
        return array_map(strval(...), $this->db->fetchFirstColumn(
            "SELECT LOWER(email) FROM customer_person WHERE LOWER(email) IN (?) UNION SELECT LOWER(value) FROM customer_contact WHERE kind = 'email' AND LOWER(value) IN (?)",
            [$addresses, $addresses],
            [ArrayParameterType::STRING, ArrayParameterType::STRING],
        ));
    }
}
