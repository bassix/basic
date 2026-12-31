<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource\Person;

use ApiPlatform\Metadata\ApiProperty;

final readonly class CompanyPersonResult
{
    /** @param array<string,mixed> $person */
    public function __construct(
        public string $id,
        public int $version,
        #[ApiProperty(openapiContext: CompanyPeople::ITEM)]
        public array $person,
    ) {
    }
}
