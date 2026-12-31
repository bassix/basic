<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** Erasure removes session payloads as well as preventing authentication. */
interface AccountSessions
{
    public function removeFor(string $id): void;
}
