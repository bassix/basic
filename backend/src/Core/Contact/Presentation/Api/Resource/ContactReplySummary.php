<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

/** Delivery metadata only; reply content and staff identities stay in the protected conversation. */
final readonly class ContactReplySummary
{
    public function __construct(public string $direction, public string $status, public string $createdAt)
    {
    }
}
