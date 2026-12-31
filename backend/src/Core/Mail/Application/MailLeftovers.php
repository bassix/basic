<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/**
 * Mails and queue entries that still name a person although their source is gone, for example because it was erased before
 * the update that brought this (#2827). Every implementation runs once a day by itself; the erasure replay after a restore
 * calls all of them, because a backup can bring such entries back. They go through SweepLeftovers: one entry stops no other.
 */
interface MailLeftovers
{
    /** @throws \RuntimeException when something is left */
    public function __invoke(): void;
}
