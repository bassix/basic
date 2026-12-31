<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Mail\Application\HeldAddresses;
use App\Core\Shared\Application\Clock;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/**
 * The accounts of staff and customers with the registrations that wait, and the new addresses somebody has asked for
 * and can still confirm. The links are read whatever their entry, so those of the customer area (entry `account`, plan
 * 31, R-31-35) count here too and that area needs no class of its own.
 */
final readonly class AccountHeldAddresses implements HeldAddresses
{
    public function __construct(private Connection $db, private Clock $clock)
    {
    }

    public function held(array $addresses): array
    {
        return array_map(strval(...), $this->db->fetchFirstColumn(
            'SELECT LOWER(email) FROM app_user WHERE LOWER(email) IN (?) UNION SELECT LOWER(new_email) FROM invitation WHERE LOWER(new_email) IN (?) AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?',
            [$addresses, $addresses, $this->clock->now()],
            [ArrayParameterType::STRING, ArrayParameterType::STRING, Types::DATETIME_IMMUTABLE],
        ));
    }
}
