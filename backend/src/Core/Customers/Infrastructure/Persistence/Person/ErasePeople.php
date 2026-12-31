<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence\Person;

use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Shared\Application\ModuleBatchEraser;
use App\Core\Shared\Module\ModuleRegistry;

final readonly class ErasePeople implements ModuleBatchEraser
{
    public function __construct(private ManagePeople $people)
    {
    }

    public function erase(string $module, string $type, string $key): bool
    {
        if (ModuleRegistry::CUSTOMERS !== $module || RetainedPeople::TYPE !== $type) {
            return false;
        }
        $this->people->eraseRetained($key);

        return true;
    }

    public function finish(string $module, array $keys): void
    {
        $this->people->endSessionsOfErased($keys);
    }
}
