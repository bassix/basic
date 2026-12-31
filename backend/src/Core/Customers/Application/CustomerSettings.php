<?php

declare(strict_types=1);

namespace App\Core\Customers\Application;

use App\Core\Shared\Application\CustomerRegistrationMode;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Module\ModuleRegistry;

final readonly class CustomerSettings implements CustomerRegistrationMode
{
    public function __construct(private ModuleSettings $settings, private RegistrationMode $registration)
    {
    }

    /** Re-read after acquiring the account lock so concurrent settings changes take effect. */
    public function current(): string
    {
        return $this->registration->current($this->settings->all(true)[ModuleRegistry::CUSTOMERS]);
    }
}
