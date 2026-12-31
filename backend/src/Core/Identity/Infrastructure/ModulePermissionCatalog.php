<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure;

use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleGate;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;

/** Filter after project additions, using only the published Shared gate contract. */
#[AsDecorator(decorates: PermissionCatalog::class, priority: -10)]
final readonly class ModulePermissionCatalog implements PermissionCatalog
{
    public function __construct(private PermissionCatalog $inner, private ModuleGate $modules)
    {
    }

    public function actionsFor(Profile|string ...$profiles): array
    {
        return $this->modules->filterActions($this->inner->actionsFor(...$profiles));
    }
}
