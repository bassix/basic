<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Published settings contract for customer registration and confirmation. */
interface CustomerRegistrationMode
{
    public function current(): string;
}
