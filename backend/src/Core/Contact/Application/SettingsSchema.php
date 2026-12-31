<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

final class SettingsSchema
{
    public const array FIELDS = [
        'confirmation'   => ['bool', false],
        'notifyOperator' => ['bool', true],
        'retentionDays'  => ['int', 365, 1, 3650],
    ];
}
