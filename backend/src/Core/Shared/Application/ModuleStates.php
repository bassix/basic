<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Persisted operator choices, independent of deploy-time availability. */
interface ModuleStates
{
    public function active(string $id): ?bool;

    public function save(string $id, bool $active): void;
}
