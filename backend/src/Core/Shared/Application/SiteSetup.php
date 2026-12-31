<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Module values can exist before the first site settings row. */
interface SiteSetup
{
    public function hasSettings(): bool;
}
