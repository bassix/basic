<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Identity\Application\CorePermissionCatalog;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\ModulePermissionCatalog;
use App\Core\Shared\Application\ModuleGate;

/** A build-out operator with customer actions and no staff writes. */
final class CustomerTestPermissions implements PermissionCatalog
{
    public bool $limited = false;

    /** @var list<string>|null */
    public ?array $grants = null;

    private readonly PermissionCatalog $base;

    public function __construct(ModuleGate $modules)
    {
        $this->base = new ModulePermissionCatalog(new CorePermissionCatalog(), $modules);
    }

    public function actionsFor(Profile|string ...$profiles): array
    {
        if (is_array($this->grants)) {
            return $this->grants;
        }
        $actions = $this->base->actionsFor(...$profiles);

        return $this->limited ? array_values(array_filter(
            $actions,
            static fn (string $action): bool => !str_starts_with($action, 'users.'),
        )) : $actions;
    }
}
