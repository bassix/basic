<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

/**
 * A link that was just issued and is not stored yet. The raw token goes into the mail once and is never stored or
 * logged; the row keeps its hash.
 */
final readonly class IssuedLink
{
    public function __construct(public string $id, #[\SensitiveParameter] public string $raw, public string $hash, public \DateTimeImmutable $expiresAt)
    {
    }
}
