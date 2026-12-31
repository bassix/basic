<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\RememberedDevicePolicy;

final readonly class SettingsRememberedDevices implements RememberedDevicePolicy
{
    public function __construct(private SiteRepository $site)
    {
    }
    public function days(): int
    {
        return $this->site->settings()->rememberDays ?? 14;
    }
}
