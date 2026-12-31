<?php

declare(strict_types=1);

namespace App\Core\Customers\Application;

final class SettingsSchema
{
    public const array FIELDS = [
        'registration'      => ['enum', 'invitation', ['open', 'invitation', 'off']],
        'accountHeaderLink' => ['bool', true],
    ];
}
