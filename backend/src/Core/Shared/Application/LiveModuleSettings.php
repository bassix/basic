<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Operational settings are read on demand and never seeded or replaced as preferences. */
interface LiveModuleSettings
{
    /** @return array<string,mixed> */
    public function read(): array;
}
