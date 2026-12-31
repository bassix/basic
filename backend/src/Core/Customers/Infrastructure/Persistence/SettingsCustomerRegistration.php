<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence;

use App\Core\Customers\Application\RegistrationMode;

final readonly class SettingsCustomerRegistration implements RegistrationMode
{
    public function current(array $settings): string
    {
        $mode = $settings['registration'];

        return \is_string($mode) ? $mode : 'invitation';
    }
}
