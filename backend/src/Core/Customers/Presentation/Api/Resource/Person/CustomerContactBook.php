<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource\Person;

use ApiPlatform\Metadata\ApiProperty;

/** The contact details of one customer, not paged. `version` is what a write has to name. */
final readonly class CustomerContactBook
{
    /** @param list<array<string, ?string>> $items */
    public function __construct(
        #[ApiProperty(description: 'Oldest first. Each has `id`, `personId` (null: the customer\'s), `kind`, `value`, `label`, `source`, `sharedAt`, `createdAt` and `updatedAt`.', openapiContext: ['type' => 'array', 'items' => ['type' => 'object']])]
        public array $items,
        public int $total,
        public int $max,
        public int $version,
    ) {
    }
}
