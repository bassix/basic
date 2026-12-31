<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Module\ModuleRegistry;

final class CorePermissionCatalog implements PermissionCatalog
{
    public function actionsFor(Profile|string ...$profiles): array
    {
        $actions = [];

        foreach ($profiles as $profile) {
            $role = (\is_string($profile) ? Profile::fromName($profile) : $profile)->value;

            foreach (ModuleRegistry::all() as $module) {
                $actions = [...$actions, ...($module->grants[$role] ?? [])];
            }
        }
        $actions = array_values(array_unique($actions));
        sort($actions);

        return $actions;
    }
}
