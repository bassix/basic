<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\PlainPassword;

interface PasswordGenerator
{
    /** A random password inside the length rule of R-95-31, from a cryptographically secure source. */
    public function generate(): PlainPassword;
}
