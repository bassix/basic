<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;

/** The profiles whose catalog row grants an action (the column "profiles allowed" of `docs/permissions.md`, R-32-39). */
final readonly class ProfilesAllowed
{
    /** @param PermissionCatalog $whileModulesOn the catalog behind the module filter */
    public function __construct(private PermissionCatalog $catalog, private PermissionCatalog $whileModulesOn)
    {
    }

    /** @return list<string> profile names in the catalog's order; empty for an action that is not catalogued */
    public function __invoke(string $action): array
    {
        $holders = $this->holders($this->catalog, $action);

        // A switched-off module withholds its actions from everybody; they stay catalogued for whoever holds them once it is on.
        return [] !== $holders ? $holders : $this->holders($this->whileModulesOn, $action);
    }

    /** @return list<string> */
    private function holders(PermissionCatalog $catalog, string $action): array
    {
        $profiles = array_filter(Profile::cases(), static fn (Profile $profile): bool => \in_array($action, $catalog->actionsFor($profile), true));

        return array_values(array_map(static fn (Profile $profile): string => $profile->value, $profiles));
    }
}
