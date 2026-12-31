<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;

/** The 202 answer of `POST /api/newsletter/subscribe`: identical for every address and every verdict (R-30-11). */
final readonly class NewsletterReceipt
{
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['enum' => ['accepted']])]
        public string $status = 'accepted',
    ) {
    }
}
