<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

interface ModuleSettings
{
    /** @return array<string, mixed> */
    public function read(string $module): array;

    /** @return array<string,array<string,mixed>> */
    public function all(bool $fresh = false): array;

    /** @param array<string,mixed> $values Only the supplied keys are written. */
    public function save(string $module, array $values, bool $initialize = false): void;
}
