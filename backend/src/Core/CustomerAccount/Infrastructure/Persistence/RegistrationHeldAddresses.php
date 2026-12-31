<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Infrastructure\Persistence;

use App\Core\Mail\Application\HeldAddresses;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;

/**
 * The registrations of the customer area in every state: one that waits, one in the trash that staff can restore, and an
 * expired one that the person can take up again. The address goes with the registration, when staff delete it.
 */
final readonly class RegistrationHeldAddresses implements HeldAddresses
{
    public function __construct(private Connection $db)
    {
    }

    public function held(array $addresses): array
    {
        return array_map(strval(...), $this->db->fetchFirstColumn('SELECT DISTINCT LOWER(email) FROM customer_registration WHERE LOWER(email) IN (?)', [$addresses], [ArrayParameterType::STRING]));
    }
}
