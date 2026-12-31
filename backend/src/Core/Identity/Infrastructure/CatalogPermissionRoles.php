<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure;

use App\Core\Identity\Application\Account;
use App\Core\Identity\Application\FindAccount;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\PermissionRoles;

final readonly class CatalogPermissionRoles implements PermissionRoles
{
    public function __construct(private PermissionCatalog $catalog, private FindAccount $accounts)
    {
    }

    public function forAccount(string $accountId): array
    {
        $account = ($this->accounts)($accountId);

        return $account instanceof Account && $account->active ? $account->permissions : [];
    }

    public function allowsAccount(string $accountId, string $action): bool
    {
        return in_array($action, $this->forAccount($accountId), true);
    }

    public function forAction(string $action): array
    {
        return array_values(array_map(static fn (Profile $role): string => $role->value, array_filter(Profile::cases(), fn (Profile $role): bool => in_array($action, $this->catalog->actionsFor($role), true))));
    }
}
