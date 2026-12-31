<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\Customer;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/**
 * What staff had on the screen when they asked for a file: the version of the customer, and what the file holds (#3060). Name,
 * number of persons and the list of what is missing belong to the version. The description belongs to the kind of the customer, so
 * a request that takes over a new version and keeps the old description is refused as well.
 */
final readonly class ConfirmedExport
{
    public function __construct(private int $version, private ExportScope $scope)
    {
    }

    /** @throws Rejected 409 unless this file of this customer is the one that was confirmed */
    public function requireFor(Customer $customer, ExportScope $file): void
    {
        if ($customer->revision !== $this->version || $file !== $this->scope) {
            throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $customer->revision]);
        }
    }
}
