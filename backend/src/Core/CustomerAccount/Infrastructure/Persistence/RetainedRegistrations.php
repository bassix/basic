<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Infrastructure\Persistence;

use App\Core\CustomerAccount\Application\Registrations;
use App\Core\Shared\Application\RetainedModuleData;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * Registrations nobody has confirmed, as the data that the customer area keeps while it is off (R-31-99). Its accounts
 * are not counted here: they belong to their customers and go with them, in the data of the module Customers.
 */
final readonly class RetainedRegistrations implements RetainedModuleData
{
    public const string TYPE = 'registrations';

    public function __construct(private Registrations $registrations)
    {
    }

    public function existsFor(string $module): bool
    {
        return ModuleRegistry::CUSTOMER_ACCOUNT === $module && $this->registrations->count() > 0;
    }

    public function counts(): array
    {
        return [self::TYPE => $this->registrations->count()];
    }

    public function targets(): iterable
    {
        foreach ($this->registrations->ids() as $id) {
            yield self::TYPE => $id;
        }
    }
}
