<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * Seals a secret mail field (a link with a raw token) before it is persisted in a queued payload and opens it only when
 * the worker renders the mail (R-95-35, R-32-31 step 4). A sealed value starts with PREFIX; other values are plaintext.
 */
interface FieldSealer
{
    public const string PREFIX = 'sealed:v1:';

    public function seal(string $plain): string;

    /** @throws \InvalidArgumentException when the value is not sealed with the current key (tampered, or the key rotated) */
    public function open(string $sealed): string;
}
