<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

interface ModuleDataEraser
{
    /** Return false for another context's target. A missing row is a successful retry. */
    public function erase(string $module, string $type, string $key): bool;
}
