<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

interface ModuleConfirmations
{
    public function clearObsoleteConfirmations(bool $legacyRelease = false): void;
}
