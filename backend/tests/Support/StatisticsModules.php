<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\SiteSetup;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use Psr\Log\NullLogger;

trait StatisticsModules
{
    private static function siteSetup(bool $configured = true): SiteSetup
    {
        $setup = self::createStub(SiteSetup::class);
        $setup->method('hasSettings')->willReturn($configured);

        return $setup;
    }

    private static function disabledInsights(): \App\Core\Insights\Application\InsightsPolicy
    {
        $preferences = self::createStub(ModuleSettings::class);

        return new \App\Core\Insights\Application\InsightsPolicy(new \App\Core\Insights\Infrastructure\SettingsUsagePolicy($preferences, self::statisticsModules(false), self::siteSetup()));
    }

    private static function statisticsModules(bool $active): ModuleGate
    {
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturnMap([['statistics', $active]]);

        return new ModuleGate(ModuleManifest::load(__DIR__ . '/../../config/modules.yaml', __FILE__ . '.absent'), $states, new NullLogger());
    }
}
