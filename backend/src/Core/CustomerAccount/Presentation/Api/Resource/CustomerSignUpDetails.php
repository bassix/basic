<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;

/**
 * What a registration says about the person, for the holder of a link that works (plan 31, R-31-52). Anybody can have
 * typed it, so the page shows it for correction before the holder confirms.
 */
final readonly class CustomerSignUpDetails
{
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['type' => ['string', 'null']])]
        public ?string $firstName,
        #[ApiProperty(required: true, openapiContext: ['type' => ['string', 'null']])]
        public ?string $lastName,
        #[ApiProperty(required: true)]
        public string $locale,
    ) {
    }
}
