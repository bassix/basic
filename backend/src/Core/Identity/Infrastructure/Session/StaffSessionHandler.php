<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Session;

use App\Core\Shared\Infrastructure\Session\LateWriteSessionHandler;
use App\Core\Shared\Infrastructure\Session\SessionRows;

/**
 * Staff sessions in the table `app_session`: a session that existed when this request read it is only ever updated,
 * never inserted again, so a request that started before a logout or a revocation cannot bring the destroyed row back
 * with its late write (R-95-30, LateWriteSessionHandler).
 */
class StaffSessionHandler extends LateWriteSessionHandler
{
    public const string TABLE = SessionRows::STAFF;

    public function __construct(\PDO $pdo, int $ttl)
    {
        parent::__construct($pdo, $ttl, self::TABLE);
    }
}
