<?php

declare(strict_types=1);

namespace App\Core\Customers\Application;

interface RegistrationMode
{
    /** @param array<string, mixed> $settings */
    public function current(array $settings): string;
}
