<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource\Person;

use ApiPlatform\Metadata\ApiProperty;

/** An address book as one viewer sees it, not paged: a side adds at most `max` rows. `version` is what a write has to name. */
final readonly class CustomerAddressBook
{
    /** @param list<array<string, bool|string|null>> $items */
    public function __construct(
        #[ApiProperty(description: 'Oldest first. Staff also get `source`, `sharedAt`, `createdAt` and `updatedAt`.', openapiContext: ['type' => 'array', 'items' => ['type' => 'object']])]
        public array $items,
        public int $total,
        public int $max,
        public int $shareMax,
        public int $version,
    ) {
    }
}
