<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Session;

use App\Core\Identity\Application\AccountSessions;
use App\Core\Shared\Infrastructure\Session\SessionRows;

/** The staff sessions of one account (SessionRows searches the payload, it never deserializes session objects). */
final readonly class DoctrineAccountSessions implements AccountSessions
{
    public function __construct(private SessionRows $rows)
    {
    }

    public function removeFor(string $id): void
    {
        $this->rows->removeNaming(StaffSessionHandler::TABLE, [$id]);
    }
}
