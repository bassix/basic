<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Read only, even while the module is unavailable. No records leave the owning context. */
interface ProjectRetention
{
    public function hasStoredData(string $module): bool;
}
