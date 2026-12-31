<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

final class SettingsSchema
{
    public const array FIELDS = [
        'defaultOpen'    => ['bool', true],
        'customersOnly'  => ['bool', false],
        'notifyOperator' => ['bool', true],
    ];
}
