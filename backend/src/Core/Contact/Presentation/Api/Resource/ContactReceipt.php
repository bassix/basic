<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;

/** The 202 answer of `POST /api/contact`: identical for accepted, quietly discarded and quarantined submissions (R-95-10). */
final readonly class ContactReceipt
{
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['enum' => ['accepted']])]
        public string $status = 'accepted',
    ) {
    }
}
