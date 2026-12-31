<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** A freshly issued link token: the raw value goes into the link once and is never stored or logged; the record keeps the hash. */
final readonly class LinkToken
{
    public function __construct(#[\SensitiveParameter] public string $raw, public string $hash, public \DateTimeImmutable $expiresAt)
    {
    }
}
