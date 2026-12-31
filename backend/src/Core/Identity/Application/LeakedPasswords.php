<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\PlainPassword;

/**
 * Whether a password appears in known data breaches (R-95-31). Implementations send no plaintext and no full hash
 * (k-anonymity); they wait at most 3 seconds and try once more before giving up.
 */
interface LeakedPasswords
{
    /** @throws LeakedPasswordCheckUnavailable when the service cannot answer: the check fails closed, never open */
    public function isLeaked(PlainPassword $password): bool;
}
