<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Domain;

/** The HMAC of an erased address and when it was erased (R-30-24): nothing else of the person remains. */
class NewsletterErasure
{
    public function __construct(public readonly string $addressHash, public readonly \DateTimeImmutable $erasedAt)
    {
    }
}
