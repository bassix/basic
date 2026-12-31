<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Session;

use Symfony\Component\HttpFoundation\Session\Storage\Handler\PdoSessionHandler;

/**
 * PdoSessionHandler on one session table without row locks (they would collide with Doctrine's transactions on the
 * shared connection). Each area has its own table and its own handler, so an id is looked up, written and destroyed in
 * that table only (R-31-16).
 *
 * A session that existed when this request read it is only ever updated, never inserted again: a request that started
 * before a logout or a revocation cannot bring the destroyed row back with its late write (R-95-30, R-31-17).
 * PdoSessionHandler does this itself from symfony/http-foundation 8.1.15 on (`existingSessionId` in `doRead`,
 * `doWrite` and `doDestroy`), so this class adds nothing to it. Before that version a late write brought the row
 * back: `composer.json` refuses every older one (`conflict`), and `StaffSessionHandlerTest` and
 * `CustomerSessionHandlerTest` hold the behaviour itself, so an update that loses it turns them red.
 */
abstract class LateWriteSessionHandler extends PdoSessionHandler
{
    public function __construct(\PDO $pdo, int $ttl, string $table)
    {
        parent::__construct($pdo, ['db_table' => SessionRows::table($table), 'lock_mode' => self::LOCK_NONE, 'ttl' => $ttl]);
    }
}
