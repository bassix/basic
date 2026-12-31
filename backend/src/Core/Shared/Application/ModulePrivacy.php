<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** First-party disclosure preflight and retained-data signal. */
interface ModulePrivacy
{
    public function requireDisclosure(string $module): void;

    public function hasStoredData(string $module): bool;
}
