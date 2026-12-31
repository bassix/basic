<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Infrastructure\Persistence;

use App\Core\CustomerAccount\Application\ManageRegistrations;
use App\Core\Shared\Application\ModuleDataEraser;
use App\Core\Shared\Module\ModuleRegistry;

final readonly class EraseRegistrations implements ModuleDataEraser
{
    public function __construct(private ManageRegistrations $registrations)
    {
    }

    public function erase(string $module, string $type, string $key): bool
    {
        if (ModuleRegistry::CUSTOMER_ACCOUNT !== $module || RetainedRegistrations::TYPE !== $type) {
            return false;
        }
        $this->registrations->eraseRetained($key);

        return true;
    }
}
