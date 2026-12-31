<?php

declare(strict_types=1);

namespace App\Core\Insights\Module;

use App\Core\Identity\Domain\Profile;
use App\Core\Insights\Application\SettingsSchema;
use App\Core\Insights\Infrastructure\Persistence\EraseInsightsData;
use App\Core\Insights\Infrastructure\Persistence\RetainedStatisticsData;
use App\Core\Insights\Infrastructure\Scheduler\CompactUsageTask;
use App\Core\Insights\Infrastructure\Scheduler\PurgeUsageTask;
use App\Core\Shared\Module\Disclosure;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;

final class ModuleDefinition implements ModuleProvider
{
    private const array INSIGHTS = ['insights.visitors'];

    public static function statistics(): StarterModule
    {
        return new StarterModule(
            context: 'Insights',
            kind: 'optional',
            actions: [self::INSIGHTS],
            grants: [
                Profile::Admin->value     => self::INSIGHTS,
                Profile::Editorial->value => self::INSIGHTS,
            ],
            routes: ['/api/admin/insights', '/api/telemetry'],
            schedulerTasks: [
                CompactUsageTask::class,
            ],
            settings: SettingsSchema::FIELDS,
            privacy: Disclosure::Usage,
            probes: [RetainedStatisticsData::class],
            erasers: [EraseInsightsData::class],
            deletionLabels: ['Statistics', 'Statistik', 'Statistiques', 'Estadísticas', 'Statistiche', 'Statistieken', 'Statystyki'],
            deletionRequiresPassword: false,
            settingsRead: 'settings.security.read',
            settingsWrite: 'settings.security.write',
            settingsPosition: 5,
            id: ModuleRegistry::STATISTICS,
            position: 10,
            actionPrefixes: ['insights.'],
            public: 2,
            retentionTasks: [PurgeUsageTask::class],
        );
    }

    public function module(): StarterModule
    {
        return self::statistics();
    }
}
