<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Shared\Application\CustomerRegistrationMode;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

final readonly class RegistrationPolicy
{
    public function __construct(private CustomerRegistrationMode $mode)
    {
    }

    public function requireOpen(): void
    {
        if ('open' !== $this->mode->current()) {
            throw new Rejected(Rejection::RegistrationClosed);
        }
    }
}
