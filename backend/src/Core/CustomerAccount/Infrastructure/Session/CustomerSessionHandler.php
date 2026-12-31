<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Infrastructure\Session;

use App\Core\Shared\Infrastructure\Session\LateWriteSessionHandler;
use App\Core\Shared\Infrastructure\Session\SessionRows;

/**
 * Customer sessions in the table `customer_session`, with the late-write protection of the staff sessions (plan 31,
 * R-31-16, R-31-17): this handler reads, writes and destroys rows of that table and of no other.
 */
final class CustomerSessionHandler extends LateWriteSessionHandler
{
    public const string TABLE = SessionRows::CUSTOMER;

    public function __construct(\PDO $pdo, int $ttl)
    {
        parent::__construct($pdo, $ttl, self::TABLE);
    }
}
