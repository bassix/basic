<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence;

use App\Core\Identity\Application\CustomerAccountRecords;
use App\Core\Shared\Application\ModuleDataEraser;
use App\Core\Shared\Module\ModuleRegistry;

final readonly class EraseCustomerData implements ModuleDataEraser
{
    public function __construct(private CustomerAccountRecords $records)
    {
    }

    public function erase(string $module, string $type, string $key): bool
    {
        return ModuleRegistry::CUSTOMERS === $module && $this->records->erase($type, $key);
    }
}
