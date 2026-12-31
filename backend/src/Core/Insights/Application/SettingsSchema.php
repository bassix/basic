<?php

declare(strict_types=1);

namespace App\Core\Insights\Application;

final class SettingsSchema
{
    public const array FIELDS = [
        'retentionDays'         => ['int', '%app.insights.retention_days%', 1, 3650],
        'respectPrivacySignals' => ['bool', '%app.insights.respect_gpc%'],
    ];
}
