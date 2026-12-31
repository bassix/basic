<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure;

use App\Core\Shared\Application\NonceSource;

final readonly class SecureNonceSource implements NonceSource
{
    public function generate(): string
    {
        return bin2hex(random_bytes(16));
    }
}
