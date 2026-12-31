<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Effective role identifiers for an action, including project permission decorators. */
interface PermissionRoles
{
    /** @return list<string> Effective actions of the current active account. */
    public function forAccount(string $accountId): array;

    /** Current account state and catalog permissions, independent of session storage. */
    public function allowsAccount(string $accountId, string $action): bool;

    /** @return list<string> */
    public function forAction(string $action): array;
}
