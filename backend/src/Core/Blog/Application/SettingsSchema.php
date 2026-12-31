<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

final class SettingsSchema
{
    public const array FIELDS = [
        'view' => ['enum', 'grid', ['grid', 'list']],
    ];
}
