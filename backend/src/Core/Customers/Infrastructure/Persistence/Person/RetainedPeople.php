<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence\Person;

use App\Core\Customers\Application\Person\People;
use App\Core\Shared\Application\RetainedModuleData;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * Customers of the person model are disclosed and offered for deletion whatever the availability of the customer
 * area. The count key is `people`: the deletion preview merges the keys of all probes, and today's accounts keep `customers`.
 */
final readonly class RetainedPeople implements RetainedModuleData
{
    public const string TYPE = 'people';

    public function __construct(private People $people)
    {
    }

    public function existsFor(string $module): bool
    {
        return ModuleRegistry::CUSTOMERS === $module && $this->people->count() > 0;
    }

    public function counts(): array
    {
        // Without a customer the key is left out, so an installation that never used the person model answers as today.
        $count = $this->people->count();

        return 0 === $count ? [] : [self::TYPE => $count];
    }

    public function targets(): iterable
    {
        foreach ($this->people->ids() as $id) {
            yield self::TYPE => $id;
        }
    }
}
