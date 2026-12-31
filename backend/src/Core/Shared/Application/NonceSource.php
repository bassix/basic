<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

interface NonceSource
{
    /** Returns 128 independent random bits as 32 lowercase hexadecimal characters. */
    public function generate(): string;
}
