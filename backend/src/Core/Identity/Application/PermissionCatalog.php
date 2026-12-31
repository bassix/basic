<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\UnknownProfile;

/**
 * The action catalog of 92 "Permissions": which actions a profile grants. Voters and `/api/me` read it; an action that
 * is not in the catalog is granted to nobody. A build-out extends it by decorating this port.
 */
interface PermissionCatalog
{
    /**
     * The effective actions of the given profiles, without duplicates and sorted.
     *
     * @return list<string>
     *
     * @throws UnknownProfile for a profile name that is not one of the three fixed profiles
     */
    public function actionsFor(Profile|string ...$profiles): array;
}
