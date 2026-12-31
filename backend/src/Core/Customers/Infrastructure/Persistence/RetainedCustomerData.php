<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence;

use App\Core\Identity\Application\CustomerAccountRecords;
use App\Core\Shared\Application\RetainedModuleData;
use App\Core\Shared\Module\ModuleRegistry;

final readonly class RetainedCustomerData implements RetainedModuleData
{
    public function __construct(private CustomerAccountRecords $records)
    {
    }

    public function existsFor(string $module): bool
    {
        return ModuleRegistry::CUSTOMERS === $module && $this->records->exists();
    }

    public function counts(): array
    {
        return $this->records->counts();
    }

    public function targets(): iterable
    {
        return $this->records->targets();
    }
}
