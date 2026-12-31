<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\Lock\SharedLockInterface;

/** Named locks on shared storage. Ownership lasts until release or handle close. */
interface StorageLocks
{
    public function lock(string $name): SharedLockInterface;
}
